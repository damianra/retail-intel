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
  recs_votadas: 0,
  llamadas: 0,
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
      json_ok: 5,
      json_fallidos: 10,
    });
    expect(r.veredicto).toBe('KEEP_BASE');
    expect(r.checks.find((c) => c.senal === 'contract_failures').suficiente).toBe(true);
  });

  it('FINE_TUNE needs volume AND a quality trigger', () => {
    const r = evaluarFinetuning({
      ...base,
      votos: MIN_LABELED,
      recs_votadas: 200,
      utiles: Math.floor(MIN_LABELED * 0.4), // 40% < 60% floor
    });
    expect(r.veredicto).toBe('FINE_TUNE');
  });

  it('volume alone is not a trigger (healthy system keeps base)', () => {
    const r = evaluarFinetuning({
      ...base,
      votos: 500,
      recs_votadas: 400,
      utiles: 450, // 90% util
      json_ok: 98,
      json_fallidos: 2,
    });
    expect(r.veredicto).toBe('KEEP_BASE');
  });

  it('acceptance only counts at volume', () => {
    const low = evaluarFinetuning({
      ...base,
      votos: MIN_LABELED,
      recs_votadas: 300,
      utiles: Math.floor(MIN_LABELED * 0.5), // 50% < 60% floor
    });
    expect(low.veredicto).toBe('FINE_TUNE');
    const lowButThin = evaluarFinetuning({
      ...base,
      votos: ACEPTACION_MIN_VOTOS - 1,
      recs_votadas: ACEPTACION_MIN_VOTOS - 1,
      utiles: 0,
    });
    expect(
      lowButThin.checks.find((c) => c.senal === 'acceptance').suficiente,
    ).toBe(false);
  });
});
