// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { detectarPatrones } from './detectar-patrones.js';
import { episodiosQuiebre, seriePosicionStock } from '../lib/stock-serie.js';

const HOY = '2026-12-01';
const DIAS = 30; // window 2026-11-02..2026-12-01

const mkProducto = (over = {}) => ({
  id: 1,
  sku: 'MR00001',
  nombre: 'Test',
  ean: '1',
  categoria: 'Almacén',
  stock_actual: 50,
  stock_minimo: 10,
  precio_venta: 100,
  proveedor_id: 1,
  estado: 'OK',
  vida_util_dias: 365,
  proveedor: { id: 1, nombre: 'Prov' },
  costo: 70,
  lead_dias: 5,
  lead_fuente: 'producto_proveedor',
  ventasDiarias: [],
  movs: [],
  alertas: [],
  preciosHistorial: [],
  mercado: { min: 90, max: 110 },
  ...over,
});

// ventas uniformes de `u` unidades cada `step` días → demanda positiva
const ventas = (u = 3, step = 2) =>
  Array.from({ length: Math.floor(DIAS / step) }, (_, i) => ({
    fecha: `2026-11-${String(2 + i * step).padStart(2, '0')}`,
    unidades: u,
  }));

// Episodio: stock cae a 0 el `desde` y repone el `hasta` (ISO MM-DD de nov).
const episodio = (desde, hasta, stock = 25) => [
  { f: '2026-11-01', cantidad_anterior: stock, cantidad_nueva: stock },
  { f: `2026-11-${desde}`, cantidad_anterior: stock, cantidad_nueva: 0, tipo_movimiento: 'VENTA' },
  { f: `2026-11-${hasta}`, cantidad_anterior: 0, cantidad_nueva: stock, tipo_movimiento: 'REPOSICION' },
];

const detectar = (productos) =>
  detectarPatrones({ hoy: HOY, dias: DIAS, productos });

describe('serie replay', () => {
  it('episodiosQuiebre detecta runs contiguos de stock ≤ 0', () => {
    const fechas = ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04'];
    const movs = [
      { f: '2026-11-02', cantidad_anterior: 9, cantidad_nueva: 0 },
      { f: '2026-11-04', cantidad_anterior: 0, cantidad_nueva: 5 },
    ];
    const pos = seriePosicionStock(movs, fechas);
    expect(pos).toEqual([9, 0, 0, 5]);
    expect(episodiosQuiebre(pos)).toEqual([
      { desde_i: 1, hasta_i: 2, dias: 2 },
    ]);
    expect(seriePosicionStock([], fechas)).toBeNull();
    expect(episodiosQuiebre(null)).toBeNull();
  });
});

describe('detectar-patrones (SPEC-05)', () => {
  it('quiebre recurrente: ≥2 episodios → tipo + tasa_oos roja', () => {
    const p = mkProducto({
      stock_actual: 25,
      ventasDiarias: ventas(4, 2),
      movs: [...episodio('05', '08'), ...episodio('20', '24').slice(1)],
    });
    const { candidatos } = detectar([p]);
    const c = candidatos.find((x) => x.tipo === 'quiebre_recurrente');
    expect(c).toBeTruthy();
    expect(c.severidad).toBe('rojo'); // 7/30 días ≈ 0.23 ≥ 0.15
    const ev = Object.fromEntries(c.evidencia.map((e) => [e.metrica, e.valor]));
    expect(ev.episodios_quiebre).toBe(2);
    expect(ev.tasa_oos).toBeCloseTo(7 / 30, 3);
    expect(ev.demanda_diaria).toBeGreaterThan(0);
    expect(ev.margen_perdido).toBeGreaterThan(0); // (100-70)·demanda·7d
  });

  it('stock=0 con demanda → critico', () => {
    const p = mkProducto({
      stock_actual: 0,
      ventasDiarias: ventas(3, 2),
      movs: [
        { f: '2026-11-28', cantidad_anterior: 10, cantidad_nueva: 0, tipo_movimiento: 'VENTA' },
      ],
    });
    const c = detectar([p]).candidatos[0];
    expect(c.severidad).toBe('critico');
    expect(c.tipo).toBe('riesgo_quiebre'); // single episode
  });

  it('stock < mínimo con demanda → riesgo_quiebre rojo', () => {
    const p = mkProducto({
      stock_actual: 5,
      stock_minimo: 10,
      ventasDiarias: ventas(3, 2),
      movs: [{ f: '2026-11-01', cantidad_anterior: 8, cantidad_nueva: 5 }],
    });
    const c = detectar([p]).candidatos[0];
    expect(c.tipo).toBe('riesgo_quiebre');
    expect(c.severidad).toBe('rojo');
  });

  it('cobertura < lead → amarillo; < lead/2 → rojo', () => {
    const base = {
      lead_dias: 10,
      ventasDiarias: ventas(2, 1), // demanda ~2/d
      movs: [{ f: '2026-11-01', cantidad_anterior: 40, cantidad_nueva: 40 }],
    };
    const amarillo = detectar([mkProducto({ ...base, stock_actual: 15 })])
      .candidatos[0];
    expect(amarillo.severidad).toBe('amarillo'); // 15/2 = 7.5 < 10
    const rojo = detectar([mkProducto({ ...base, stock_actual: 8 })])
      .candidatos[0];
    expect(rojo.severidad).toBe('rojo'); // 8/2 = 4 < 5
  });

  it('verde watch: cobertura dentro de lead+buffer con demanda creciente', () => {
    const p = mkProducto({
      stock_actual: 18,
      lead_dias: 10,
      // baja pero creciente → demanda ~1.3 → cobertura ≈14 ∈ [10,17)
      ventasDiarias: Array.from({ length: 29 }, (_, i) => ({
        fecha: `2026-11-${String(2 + i).padStart(2, '0')}`,
        unidades: i >= 20 ? 2 : 1,
      })),
      movs: [{ f: '2026-11-01', cantidad_anterior: 30, cantidad_nueva: 30 }],
    });
    const c = detectar([p]).candidatos[0];
    expect(c.tipo).toBe('riesgo_quiebre');
    expect(c.severidad).toBe('verde');
  });

  it('producto sano no produce candidatos', () => {
    const p = mkProducto({ stock_actual: 500, ventasDiarias: ventas(2, 1) });
    expect(detectar([p]).candidatos).toHaveLength(0);
  });

  it('quiebre sistémico: ≥3 productos del mismo proveedor → entidad proveedor', () => {
    const miembros = [1, 2, 3].map((i) =>
      mkProducto({
        id: i,
        sku: `MR0000${i}`,
        stock_actual: 20,
        ventasDiarias: ventas(3, 2),
        // episodio reciente — el playbook exige "within the same week"
        movs: episodio('24', '28'),
      }),
    );
    const { candidatos } = detectar(miembros);
    const s = candidatos.filter((c) => c.tipo === 'quiebre_sistemico');
    const prov = s.find((c) => c.entidad_tipo === 'proveedor');
    const cat = s.find((c) => c.entidad_tipo === 'categoria');
    expect(prov.entidad_id).toBe(1);
    expect(cat.entidad_nombre).toContain('Almacén');
    const ev = Object.fromEntries(prov.evidencia.map((e) => [e.metrica, e.valor]));
    expect(ev.productos_con_quiebre).toBe(3);
    expect(ev.skus).toBe('MR00001,MR00002,MR00003');
  });

  it('sistémico exige señal reciente — episodios viejos no agrupan', () => {
    const miembros = [1, 2, 3].map((i) =>
      mkProducto({
        id: i,
        sku: `MR0000${i}`,
        stock_actual: 20,
        ventasDiarias: ventas(3, 2),
        movs: episodio('05', '09'), // old episode → riesgo but not systemic
      }),
    );
    const { candidatos } = detectar(miembros);
    expect(candidatos.filter((c) => c.tipo === 'riesgo_quiebre')).toHaveLength(3);
    expect(candidatos.filter((c) => c.tipo === 'quiebre_sistemico')).toHaveLength(0);
  });

  it('precio_riesgo: SOBRE_MAX en top-seller', () => {
    const p = mkProducto({
      precio_venta: 150,
      mercado: { min: 90, max: 120 },
      ventasDiarias: ventas(5, 1),
      movs: [{ f: '2026-11-01', cantidad_anterior: 90, cantidad_nueva: 90 }],
    });
    const { candidatos } = detectar([p]);
    const c = candidatos.find((x) => x.tipo === 'precio_riesgo');
    expect(c).toBeTruthy();
    const ev = Object.fromEntries(c.evidencia.map((e) => [e.metrica, e.valor]));
    expect(ev.zona_precio).toBe('SOBRE_MAX');
    expect(ev.indice_precio).toBeCloseTo(166.7, 1);
  });

  it('sin cadena de movimientos → dias_en_quiebre null, no inventado', () => {
    const p = mkProducto({
      stock_actual: 3,
      stock_minimo: 10,
      ventasDiarias: ventas(3, 2),
      movs: [],
    });
    const c = detectar([p]).candidatos[0];
    expect(c).toBeTruthy(); // stock<min + demand → rojo anyway
    const ev = Object.fromEntries(c.evidencia.map((e) => [e.metrica, e.valor]));
    expect('dias_en_quiebre' in ev).toBe(false); // null metrics drop out
    expect('tasa_oos' in ev).toBe(false);
  });

  it('candidatos ordenados por severidad descendente', () => {
    const critico = mkProducto({
      id: 1, stock_actual: 0, ventasDiarias: ventas(3, 2),
      movs: [{ f: '2026-11-28', cantidad_anterior: 9, cantidad_nueva: 0 }],
    });
    const amarillo = mkProducto({
      id: 2, sku: 'MR00002', stock_actual: 15, lead_dias: 10,
      ventasDiarias: ventas(2, 1),
      movs: [{ f: '2026-11-01', cantidad_anterior: 30, cantidad_nueva: 30 }],
    });
    const { candidatos } = detectar([amarillo, critico]);
    expect(candidatos[0].severidad).toBe('critico');
  });
});
