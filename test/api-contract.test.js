// Static contract of the api surface. Every backend endpoint must
// stay registered in its routes file. If the domain removes/relocates
// an endpoint, updating this file is honest — but a failure means
// broken wiring.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ENDPOINTS = [
  {
    method: 'get',
    path: '/api/info',
    file: 'info.js',
  },
];

const find = (dir, name) => {
  if (!existsSync(dir)) return null;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) {
      const hit = find(p, name);
      if (hit) return hit;
    } else if (f === name) return p;
  }
  return null;
};

describe('api contract (domain endpoints registered)', () => {
  for (const e of ENDPOINTS) {
    it(`${e.method.toUpperCase()} ${e.path} (${e.file})`, () => {
      const file = find('server', e.file);
      expect(file, `${e.file} must exist under server/`).toBeTruthy();
      const src = readFileSync(file, 'utf8');
      const re = new RegExp(`router\\.${e.method}\\(`);
      expect(src, `${e.file} must register ${e.method.toUpperCase()}`).toMatch(re);
    });
  }
});
