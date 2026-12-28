// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import {
  FECHA_SNAPSHOT_COMPETENCIA,
  fetchSnapshotCompetencia,
  fuenteCompetencia,
} from './competencia-dwh.js';

afterEach(() => {
  delete process.env.COMPETENCIA_DWH_URL;
});

const listen = (handler) =>
  new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, () => resolve(server));
  });

describe('competencia-dwh (SPEC-03)', () => {
  it('defaults to the CSV mock and honors the DWH contract', async () => {
    expect(fuenteCompetencia()).toBe('csv-simulado');
    const snap = await fetchSnapshotCompetencia();
    expect(snap.fuente).toBe('csv-simulado');
    expect(snap.fecha_snapshot).toBe(FECHA_SNAPSHOT_COMPETENCIA);
    expect(snap.fecha_snapshot).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(snap.items.length).toBeGreaterThan(0);
    for (const it of snap.items) {
      expect(typeof it.ean).toBe('string');
      expect(typeof it.cadena).toBe('string');
      expect(it).toHaveProperty('sku_cadena');
      expect(it).toHaveProperty('precio');
      expect(it).toHaveProperty('precio_lista');
    }
    // Same shape as the real DWH: 4 rows per ean, one per chain.
    const porEan = new Map();
    for (const it of snap.items) porEan.set(it.ean, (porEan.get(it.ean) ?? 0) + 1);
    expect(new Set(porEan.values())).toEqual(new Set([4]));
    const cadenas = new Set(snap.items.map((i) => i.cadena));
    expect(cadenas).toEqual(new Set(['DIA', 'COTO', 'CARREFOUR', 'LA_ANONIMA']));
  });

  it('fetches the real DWH when COMPETENCIA_DWH_URL is set', async () => {
    const payload = {
      fecha_snapshot: '2026-12-01',
      items: [
        { ean: '7790001', cadena: 'DIA', sku_cadena: 's1', precio: 10.5, precio_lista: 12 },
      ],
    };
    const server = await listen((req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(payload));
    });
    try {
      process.env.COMPETENCIA_DWH_URL = `http://localhost:${server.address().port}/snapshot`;
      expect(fuenteCompetencia()).toBe('dwh');
      const snap = await fetchSnapshotCompetencia();
      expect(snap.fuente).toBe('dwh');
      expect(snap.fecha_snapshot).toBe('2026-12-01');
      expect(snap.items).toEqual(payload.items);
    } finally {
      server.close();
    }
  });

  it('rejects malformed DWH payloads instead of ingesting garbage', async () => {
    const server = await listen((req, res) => res.end('{"nope":1}'));
    try {
      process.env.COMPETENCIA_DWH_URL = `http://localhost:${server.address().port}/`;
      await expect(fetchSnapshotCompetencia()).rejects.toThrow(/payload/);
    } finally {
      server.close();
    }
  });

  it('surfaces non-200 DWH responses as errors', async () => {
    const server = await listen((req, res) => {
      res.statusCode = 503;
      res.end('down');
    });
    try {
      process.env.COMPETENCIA_DWH_URL = `http://localhost:${server.address().port}/`;
      await expect(fetchSnapshotCompetencia()).rejects.toThrow(/503/);
    } finally {
      server.close();
    }
  });
});
