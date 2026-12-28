// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest';
import { closeRaizDb } from '../../server/db.js';
import { leerPrecios } from './leer-precios.js';

// Real mercadoraiz-db read — same integration style as
// leer-quiebres.test.js.
afterAll(() => closeRaizDb());

describe('leer-precios (SPEC-04/05 pricing profile, RO pool)', () => {
  it('pulls products with market rows from the latest snapshot only', async () => {
    const { hoy, dias, productos } = await leerPrecios();
    expect(hoy).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(dias).toBe(90);
    expect(productos.length).toBeGreaterThan(1000);

    const conMercado = productos.filter((p) => p.cadenas.length > 0);
    expect(conMercado.length).toBeGreaterThan(1000);

    for (const p of conMercado) {
      // DISTINCT ON guarantees one row per cadena — never a blend
      // of snapshots (the doc's hard rule).
      const cadenas = new Set(p.cadenas.map((c) => c.cadena));
      expect(cadenas.size).toBe(p.cadenas.length);
      const snapshots = new Set(p.cadenas.map((c) => String(c.snapshot)));
      expect(snapshots.size).toBe(1);
      // min/max envelope over visible cadenas (NULL price = "no
      // data" in the latest snapshot — kept, excluded from math)
      const precios = p.cadenas.map((c) => c.precio).filter((x) => x != null);
      expect(precios.length).toBeGreaterThan(0);
      expect(p.mercado.min).toBe(Math.min(...precios));
      expect(p.mercado.max).toBe(Math.max(...precios));
      // derived promo flag matches precio vs precio_lista
      for (const c of p.cadenas) {
        expect(c.en_promo).toBe(
          c.precio != null &&
            c.precio_lista != null &&
            c.precio < c.precio_lista,
        );
      }
    }

    const conVentas = productos.filter((p) => p.ventasDiarias.length > 0);
    expect(conVentas.length).toBeGreaterThan(1000);
    const conCosto = productos.filter((p) => p.costo != null);
    expect(conCosto.length).toBeGreaterThan(1000);
  });
});
