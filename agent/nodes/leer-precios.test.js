// @vitest-environment node
import 'dotenv/config';
import { afterAll, describe, expect, it } from 'vitest';
import {
  closeRadarDb,
  closeRaizDb,
  openRadarDb,
} from '../../server/db.js';
import { leerPrecios } from './leer-precios.js';

// Real mercadoraiz-db (+ optional retail-radar) reads — same
// integration style as leer-quiebres.test.js.
afterAll(async () => {
  await closeRadarDb();
  await closeRaizDb();
});

const EXPECTED_CADENAS = new Set(['DIA', 'COTO', 'CARREFOUR', 'LA_ANONIMA']);

describe('leer-precios — raiz precios_competencia fallback (radar: null)', () => {
  it('pulls market rows from the latest snapshot only', async () => {
    const { hoy, dias, productos } = await leerPrecios({ radar: null });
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
  });
});

describe('leer-precios — live retail-radar DWH (task 22)', () => {
  it('reads v_product_prices joined by ean (when DATABASE_URL_RADAR set)', async () => {
    const radar = await openRadarDb();
    if (!radar) {
      console.log('DATABASE_URL_RADAR unset — skipping live radar check');
      return;
    }
    const { productos } = await leerPrecios({ radar });
    const conMercado = productos.filter((p) => p.cadenas.length > 0);
    // near-total EAN overlap between our catalog and the radar
    expect(conMercado.length).toBeGreaterThan(1400);

    for (const p of conMercado) {
      const cadenas = new Set(p.cadenas.map((c) => c.cadena));
      expect(cadenas.size).toBe(p.cadenas.length);
      for (const c of p.cadenas) {
        expect(EXPECTED_CADENAS).toContain(c.cadena);
        expect(c.en_promo).toBe(
          c.precio != null &&
            c.precio_lista != null &&
            c.precio < c.precio_lista,
        );
      }
      const precios = p.cadenas.map((c) => c.precio).filter((x) => x != null);
      expect(precios.length).toBeGreaterThan(0);
      expect(p.mercado.min).toBe(Math.min(...precios));
      expect(p.mercado.max).toBe(Math.max(...precios));
    }
  });

  it('the radar RO role cannot write (SELECT-only grants)', async () => {
    const radar = await openRadarDb();
    if (!radar) return;
    await expect(radar.run('DELETE FROM products')).rejects.toMatchObject({
      code: '42501',
    });
  });
});
