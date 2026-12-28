// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest';
import { closeRaizDb } from '../../server/db.js';
import { leerQuiebres } from './leer-quiebres.js';

// Real mercadoraiz-db read — same integration style as raiz.test.js.
afterAll(() => closeRaizDb());

describe('leer-quiebres (SPEC-05, RO pool)', () => {
  it('pulls the full product context grouped per product', async () => {
    const { hoy, dias, productos } = await leerQuiebres();
    expect(hoy).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(dias).toBe(90);
    expect(productos.length).toBeGreaterThan(1000);

    const conMovs = productos.filter((p) => p.movs.length > 0);
    const conVentas = productos.filter((p) => p.ventasDiarias.length > 0);
    const conLead = productos.filter((p) => p.lead_dias != null);
    const conMercado = productos.filter((p) => p.mercado.min != null);
    expect(conMovs.length).toBe(productos.length);
    // dead stock is real: not every product sold in the last 90d,
    // and a few SKUs have no market snapshot — assert coverage, not
    // universality.
    expect(conVentas.length).toBeGreaterThan(1000);
    expect(conLead.length).toBe(productos.length);
    expect(conMercado.length).toBeGreaterThan(1000);

    const p = conVentas[0];
    expect(p).toHaveProperty('sku');
    expect(p).toHaveProperty('lead_fuente');
    expect(p.ventasDiarias[0]).toHaveProperty('fecha');
    expect(p.ventasDiarias[0]).toHaveProperty('unidades');
    expect(p.movs[0]).toHaveProperty('cantidad_nueva');
    // movs reach back before the window to anchor positions
    expect(p.movs[0].f <= hoy).toBe(true);
  });

  it('a product with QUIEBRE alerts carries them', async () => {
    const { productos } = await leerQuiebres();
    const conQuiebre = productos.filter((p) =>
      p.alertas.some((a) => a.tipo === 'QUIEBRE'),
    );
    expect(conQuiebre.length).toBeGreaterThan(0);
  });
});
