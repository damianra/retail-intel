// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { detectarPrecios } from './detectar-precios.js';

const HOY = '2026-12-01';
const DIAS = 30; // window 2026-11-02..2026-12-01

// uniform daily sales → positive demand, cv ≈ 0 (stable); step 2
// leaves zero-days between sales → cv ≈ 1 (NOT stable). Use step=1
// when the fixture must read as stable demand.
const ventas = (u = 3, step = 2) =>
  Array.from({ length: Math.floor(DIAS / step) }, (_, i) => ({
    fecha: `2026-11-${String(2 + i * step).padStart(2, '0')}`,
    unidades: u,
  }));

// lumpy sales → high cv (unstable demand)
const ventasInestables = () => [
  { fecha: '2026-11-02', unidades: 30 },
  { fecha: '2026-11-15', unidades: 0 },
  { fecha: '2026-11-29', unidades: 30 },
];

const cadena = (precio, lista, name = 'COTO') => ({
  cadena: name,
  precio,
  precio_lista: lista,
  en_promo: lista != null && precio < lista,
  agresiva: lista != null && precio < lista * 0.85,
  snapshot: '2026-11-30',
});

let seq = 0;
const mk = (over = {}) => ({
  id: ++seq,
  sku: `MR${String(seq).padStart(5, '0')}`,
  nombre: `Prod ${seq}`,
  categoria: 'Almacén',
  stock_actual: 50,
  precio_venta: 100,
  costo: 70,
  ventasDiarias: ventas(3),
  cadenas: [cadena(95, 100, 'COTO'), cadena(105, 100, 'DIA')],
  mercado: { min: 95, max: 105 },
  ...over,
});

// filler products pull the p80 demand floor where the test needs it
const relleno = (n, u) =>
  Array.from({ length: n }, () =>
    mk({ ventasDiarias: ventas(u), precio_venta: 100, mercado: { min: 98, max: 102 } }),
  );

const run = (productos) =>
  detectarPrecios({ hoy: HOY, dias: DIAS, productos }).candidatos;

const senalDe = (c) => c.evidencia.find((e) => e.metrica === 'senal')?.valor;

describe('detectar-precios (SPEC-04/05 pricing profile)', () => {
  it('SOBRE_MAX on a top-demand product with an aggressive promo → critico PRESION_COMPETITIVA', () => {
    const target = mk({
      precio_venta: 120,
      ventasDiarias: ventas(10),
      cadenas: [cadena(80, 100, 'COTO'), cadena(105, 110, 'DIA')],
      mercado: { min: 80, max: 105 },
    });
    // fillers low demand → p80 floor = target's 10
    const cs = run([target, ...relleno(5, 1)]);
    const c = cs.find((x) => x.entidad_id === target.id);
    expect(c.severidad).toBe('critico');
    expect(senalDe(c)).toBe('PRESION_COMPETITIVA');
    expect(c.tipo).toBe('precio_riesgo');
    expect(c.evidencia).toContainEqual({ metrica: 'indice_precio', valor: 150 });
  });

  it('SOBRE_MAX on top demand without aggressive promos → rojo SOBRE_MAX_TOP', () => {
    const target = mk({
      precio_venta: 120,
      ventasDiarias: ventas(10),
      cadenas: [cadena(100, 105, 'COTO'), cadena(100, 105, 'DIA')],
      mercado: { min: 100, max: 100 },
    });
    const c = run([target, ...relleno(5, 1)]).find(
      (x) => x.entidad_id === target.id,
    );
    expect(c.severidad).toBe('rojo');
    expect(senalDe(c)).toBe('SOBRE_MAX_TOP');
  });

  it('SOBRE_MAX on a slow product → amarillo SOBRE_MAX', () => {
    const target = mk({
      precio_venta: 120,
      ventasDiarias: ventas(1),
      mercado: { min: 100, max: 110 },
      cadenas: [cadena(100, 110)],
    });
    const c = run([target, ...relleno(5, 10)]).find(
      (x) => x.entidad_id === target.id,
    );
    expect(c.severidad).toBe('amarillo');
    expect(senalDe(c)).toBe('SOBRE_MAX');
  });

  it('BAJO_MIN with index < 70 → rojo SUBVALUADO regardless of demand shape', () => {
    const target = mk({
      precio_venta: 60,
      ventasDiarias: ventasInestables(),
      cadenas: [cadena(100, 110)],
      mercado: { min: 100, max: 110 },
    });
    const c = run([target]).find((x) => x.entidad_id === target.id);
    expect(c.severidad).toBe('rojo');
    expect(senalDe(c)).toBe('SUBVALUADO');
    expect(c.evidencia).toContainEqual({ metrica: 'indice_precio', valor: 60 });
  });

  it('BAJO_MIN with index < 85 and stable demand → amarillo OPORTUNIDAD_MARGEN', () => {
    const target = mk({
      precio_venta: 80,
      costo: 50,
      ventasDiarias: ventas(4, 1),
      cadenas: [cadena(100, 110)],
      mercado: { min: 100, max: 110 },
    });
    const c = run([target]).find((x) => x.entidad_id === target.id);
    expect(c.severidad).toBe('amarillo');
    expect(senalDe(c)).toBe('OPORTUNIDAD_MARGEN');
    // upside = (min*0.98 - precio) × demanda > 0
    const m = c.evidencia.find((e) => e.metrica === 'margen_oportunidad_dia');
    expect(m.valor).toBeGreaterThan(0);
  });

  it('BAJO_MIN with index < 85 but unstable demand → no candidate', () => {
    const target = mk({
      precio_venta: 80,
      ventasDiarias: ventasInestables(),
      cadenas: [cadena(100, 110)],
      mercado: { min: 100, max: 110 },
    });
    expect(run([target])).toHaveLength(0);
  });

  it('EN_RANGO top product under aggressive-promo pressure → verde PROMO_SOMBRA', () => {
    const target = mk({
      precio_venta: 105,
      ventasDiarias: ventas(10),
      cadenas: [cadena(80, 100, 'COTO'), cadena(110, 110, 'DIA')],
      mercado: { min: 80, max: 110 },
    });
    const c = run([target, ...relleno(5, 1)]).find(
      (x) => x.entidad_id === target.id,
    );
    expect(c.severidad).toBe('verde');
    expect(senalDe(c)).toBe('PROMO_SOMBRA');
  });

  it('EN_RANGO with no promo pressure → no candidate', () => {
    const target = mk({
      precio_venta: 100,
      cadenas: [cadena(95, 95), cadena(105, 105)],
      mercado: { min: 95, max: 105 },
    });
    expect(run([target, ...relleno(5, 1)])).toHaveLength(0);
  });

  it('SIN_DATOS (no market snapshot) → no candidate', () => {
    const target = mk({ cadenas: [], mercado: { min: null, max: null } });
    expect(run([target])).toHaveLength(0);
  });

  it('emits the full evidence set the contract requires', () => {
    const target = mk({
      precio_venta: 60,
      cadenas: [cadena(100, 110)],
      mercado: { min: 100, max: 110 },
    });
    const c = run([target])[0];
    for (const m of [
      'senal',
      'zona_precio',
      'indice_precio',
      'precio_venta',
      'min_mercado',
      'max_mercado',
      'cadenas_en_promo',
      'cadenas_promo_agresiva',
      'demanda_diaria',
      'top_demanda',
    ]) {
      expect(c.evidencia.map((e) => e.metrica)).toContain(m);
    }
  });
});
