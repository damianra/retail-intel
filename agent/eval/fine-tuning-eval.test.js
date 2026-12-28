// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  ACEPTACION_MIN_VOTOS,
  MIN_LABELED,
  evaluarFinetuning,
} from './fine-tuning-eval.js';

const base = {
  votos: 0,
  utiles: 0,
  recs_utiles: 0,
  recs_votadas: 0,
  json_ok: 0,
  json_fallidos: 0,
  fallbacks: 0,
};

describe('evaluarFinetuning', () => {
  it('KEEP_BASE with an empty system', () => {
    expect(evaluarFinetuning(base).veredicto).toBe('KEEP_BASE');
  });

  it('data gate: quality trigger without dataset still keeps base', () => {
    // Contract failing but only 2 votes — training impossible.
    const r = evaluarFinetuning({
      ...base,
      votos: 2,
      recs_votadas: 2,
      recs_utiles: 1,
      json_ok: 5,
      json_fallidos: 10,
    });
    expect(r.veredicto).toBe('KEEP_BASE');
    expect(
      r.checks.find((c) => c.senal === 'contract_failures').suficiente,
    ).toBe(true);
  });

  it('FINE_TUNE needs volume AND a quality trigger', () => {
    const r = evaluarFinetuning({
      ...base,
      votos: MIN_LABELED,
      recs_votadas: 200,
      recs_utiles: Math.floor(200 * 0.4), // 40% of voted recs util
    });
    expect(r.veredicto).toBe('FINE_TUNE');
  });

  it('volume alone is not a trigger (healthy system keeps base)', () => {
    const r = evaluarFinetuning({
      ...base,
      votos: 500,
      recs_votadas: 400,
      recs_utiles: 360, // 90% of voted recs
      json_ok: 98,
      json_fallidos: 2,
    });
    expect(r.veredicto).toBe('KEEP_BASE');
  });

  it('acceptance is rec-level (SPEC-10.4) and only counts at volume', () => {
    const low = evaluarFinetuning({
      ...base,
      votos: MIN_LABELED,
      recs_votadas: MIN_LABELED,
      recs_utiles: Math.floor(MIN_LABELED * 0.5), // 50% < 60% floor
    });
    expect(low.veredicto).toBe('FINE_TUNE');
    // Below the recs-votadas floor the trigger does not fire —
    // even though a vote-share metric would look terrible.
    const thin = evaluarFinetuning({
      ...base,
      votos: ACEPTACION_MIN_VOTOS + 10,
      recs_votadas: ACEPTACION_MIN_VOTOS - 1,
      recs_utiles: 0,
    });
    expect(
      thin.checks.find((c) => c.senal === 'acceptance').suficiente,
    ).toBe(false);
  });
});
