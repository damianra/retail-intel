// SPEC-03 — competitor DWH client. In production it queries the
// external API (COMPETENCIA_DWH_URL); without a configured URL it
// simulates that query by reading the local extract
// data/articles_sample.csv — the same file retail-radar exported,
// served under the real API's contract.
//
// Payload contract (what the DWH returns, real or simulated):
//   {
//     fecha_snapshot: 'YYYY-MM-DD',
//     items: [{ ean, cadena, sku_cadena, precio, precio_lista }]
//   }
// `precio` null = the chain did not carry that SKU that day (the
// item still exists — the row records the absence of data).
// The join to `productos` is by `ean` (universal key).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CSV_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'data',
  'articles_sample.csv',
);
const COLUMNAS_CSV = 22;

// Snapshot date of the retail-radar extract — deterministic like the
// file: a new extract changes the CSV and this constant.
export const FECHA_SNAPSHOT_COMPETENCIA = '2026-11-20';

// Config is read per call (not at module level): lets the source be
// swapped without restart — and lets tests point at a stub.
const timeoutMs = () => Number(process.env.COMPETENCIA_DWH_TIMEOUT_MS) || 10_000;
const urlDwh = () => process.env.COMPETENCIA_DWH_URL;

// Source label — 'radar-pg' when the direct RO pool is configured
// (task 22: the real DWH integration lives in db.js/leer-precios,
// this client remains the dev/simulated fallback).
export const fuenteCompetencia = () =>
  process.env.DATABASE_URL_RADAR
    ? 'radar-pg'
    : urlDwh()
      ? 'dwh'
      : 'csv-simulado';

// CSV line split honoring quoted fields (RFC-4180: commas inside
// "..." do not separate; "" escapes a quote).
function splitCsvLine(linea) {
  const campos = [];
  let campo = '';
  let enComillas = false;
  for (let i = 0; i < linea.length; i++) {
    const ch = linea[i];
    if (enComillas) {
      if (ch === '"' && linea[i + 1] === '"') {
        campo += '"';
        i++;
      } else if (ch === '"') {
        enComillas = false;
      } else {
        campo += ch;
      }
    } else if (ch === '"') {
      enComillas = true;
    } else if (ch === ',') {
      campos.push(campo);
      campo = '';
    } else {
      campo += ch;
    }
  }
  campos.push(campo);
  return campos;
}

// Simulated snapshot: the CSV is the same extract the API would
// serve — one flat item per article × chain, mapped straight to the
// contract (4 rows per SKU, as the DWH would return them).
function snapshotSimulado() {
  const lineas = readFileSync(CSV_PATH, 'utf8').trim().split('\n');
  const header = splitCsvLine(lineas[0]);
  if (header.length !== COLUMNAS_CSV || header[0] !== 'product_id') {
    throw new Error(`unexpected CSV: header of ${header.length} columns`);
  }
  const num = (v) => {
    const n = v === '' ? null : Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const txt = (v) => (v === '' ? null : v.trim());
  const CADENAS = [
    ['DIA', 7, 8, 9],
    ['COTO', 10, 11, 12],
    ['CARREFOUR', 13, 14, 15],
    ['LA_ANONIMA', 16, 17, 18],
  ];
  const items = [];
  for (const [i, linea] of lineas.slice(1).entries()) {
    const c = splitCsvLine(linea);
    if (c.length !== COLUMNAS_CSV) {
      throw new Error(`CSV row ${i + 2}: ${c.length} columns, expected ${COLUMNAS_CSV}`);
    }
    const ean = c[5].trim() || null;
    for (const [cadena, iSku, iPrecio, iLista] of CADENAS) {
      items.push({
        ean,
        cadena,
        sku_cadena: txt(c[iSku]),
        precio: num(c[iPrecio]),
        precio_lista: num(c[iLista]),
      });
    }
  }
  return { fecha_snapshot: FECHA_SNAPSHOT_COMPETENCIA, items };
}

// Minimal validation of the real DWH payload — fail loudly before
// downstream code ingests garbage.
function validarPayload(payload) {
  if (!payload || typeof payload.fecha_snapshot !== 'string' || !Array.isArray(payload.items)) {
    throw new Error('competencia DWH: payload without {fecha_snapshot, items[]}');
  }
  for (const it of payload.items) {
    if (typeof it.ean !== 'string' || typeof it.cadena !== 'string') {
      throw new Error('competencia DWH: item without ean/cadena');
    }
  }
  return payload;
}

async function snapshotRemoto(url) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs()),
    headers: { accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`competencia DWH answered ${res.status}`);
  return validarPayload(await res.json());
}

// Single query point — returns the snapshot plus its source so the
// caller can report it (and logs distinguish simulated vs real).
export async function fetchSnapshotCompetencia() {
  const url = urlDwh();
  if (!url) return { fuente: 'csv-simulado', ...snapshotSimulado() };
  return { fuente: 'dwh', ...(await snapshotRemoto(url)) };
}
