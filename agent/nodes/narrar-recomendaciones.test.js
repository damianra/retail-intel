// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  narrarRecomendaciones,
  narrativaTemplate,
  recomendacionTemplate,
} from './narrar-recomendaciones.js';

const cand = (over = {}) => ({
  tipo: 'riesgo_quiebre',
  entidad_tipo: 'producto',
  entidad_id: 5,
  entidad_nombre: 'Leche Entera 1L (MR00042)',
  severidad: 'amarillo',
  evidencia: [
    { metrica: 'cobertura_dias', valor: 4 },
    { metrica: 'demanda_diaria', valor: 2.5 },
    { metrica: 'tasa_oos', valor: 0.1 },
    { metrica: 'dias_en_quiebre', valor: 3 },
    { metrica: 'cv_demanda', valor: 0.4 },
    { metrica: 'lead_esperado_d', valor: 7 },
  ],
  citas: ['[framework-quiebres §3]'],
  contexto: '[framework-quiebres §3]\nSafety stock...',
  ...over,
});

const okJson = JSON.stringify({
  titulo: 'Leche Entera 1L — riesgo de quiebre por cobertura',
  accion: 'Adelantar reposición: cobertura 4d < lead 7d',
  impacto_estimado: '~30u/día en riesgo',
  confianza: 0.72,
  narrativa_md: '### Hallazgo\nCobertura bajo el lead…',
});

const llmOk = async (model, prompt, opts) => ({
  llm: true,
  text: okJson,
  model: 'stub',
  tokensIn: 10,
  tokensOut: 20,
});

describe('narrar-recomendaciones (SPEC-05)', () => {
  it('verde candidates get a template, never an LLM call', async () => {
    let llamadas = 0;
    const spy = async () => {
      llamadas++;
      return llmOk();
    };
    const { recomendaciones, metricas } = await narrarRecomendaciones({
      candidatos: [cand({ severidad: 'verde' })],
      generate: spy,
    });
    expect(llamadas).toBe(0);
    expect(metricas.llm_llamadas).toBe(0);
    expect(metricas.llm).toBe(false);
    expect(recomendaciones[0].llm).toBe(false);
    expect(recomendaciones[0].severidad).toBe('verde');
    expect(recomendaciones[0].narrativa_md).toContain('Leche Entera 1L');
  });

  it('>=amarillo with LLM up: LLM fields merged over candidate structure', async () => {
    const { recomendaciones, metricas } = await narrarRecomendaciones({
      candidatos: [cand()],
      generate: llmOk,
    });
    const r = recomendaciones[0];
    expect(r.llm).toBe(true);
    expect(r.titulo).toContain('Leche Entera');
    expect(r.accion).toBeTruthy();
    expect(r.confianza).toBe(0.72);
    // deterministic fields never come from the model
    expect(r.tipo).toBe('riesgo_quiebre');
    expect(r.severidad).toBe('amarillo');
    expect(r.evidencia).toHaveLength(6);
    expect(r.reglas_aplicadas).toContain('framework-quiebres#traffic-light');
    expect(r.reglas_aplicadas).toContain('[framework-quiebres §3]');
    expect(metricas).toMatchObject({ llm_llamadas: 1, tokens_in: 10, tokens_out: 20, llm: true });
  });

  it('invalid JSON → retries once, then template', async () => {
    let n = 0;
    const siempreMalo = async () => {
      n++;
      return { llm: true, text: 'no json here', model: 'stub', tokensIn: 1, tokensOut: 1 };
    };
    const { recomendaciones, metricas } = await narrarRecomendaciones({
      candidatos: [cand()],
      generate: siempreMalo,
    });
    expect(n).toBe(2); // attempt + 1 retry
    expect(metricas.llm_llamadas).toBe(2);
    expect(metricas.json_fallidos).toBe(2);
    expect(metricas.json_ok).toBe(0);
    expect(recomendaciones[0].llm).toBe(false);
    expect(recomendaciones[0].titulo).toContain('stockout risk');
  });

  it('second attempt valid → llm:true', async () => {
    let n = 0;
    const unaVez = async () => {
      n++;
      return n === 1
        ? { llm: true, text: 'basura', model: 'stub', tokensIn: 0, tokensOut: 0 }
        : llmOk();
    };
    const { recomendaciones } = await narrarRecomendaciones({
      candidatos: [cand()],
      generate: unaVez,
    });
    expect(recomendaciones[0].llm).toBe(true);
    expect(n).toBe(2);
  });

  it('Ollama down → immediate templates, llm_llamadas=0', async () => {
    let n = 0;
    const caido = async () => {
      n++;
      return { llm: false, text: null, model: 'stub', tokensIn: 0, tokensOut: 0 };
    };
    const { recomendaciones, metricas } = await narrarRecomendaciones({
      candidatos: [cand(), cand({ entidad_id: 6, severidad: 'rojo' })],
      generate: caido,
    });
    expect(n).toBe(1); // first candidate → break, no retry
    expect(metricas.llm_llamadas).toBe(0);
    expect(metricas.llm).toBe(false);
    expect(metricas.llm_evitadas).toBe(1); // second candidate triaged after down
    expect(recomendaciones.every((r) => r.llm === false)).toBe(true);
  });

  it('metricas: llm_evitadas counts verde triage; json_ok counts valid parses', async () => {
    const { metricas } = await narrarRecomendaciones({
      candidatos: [cand(), cand({ entidad_id: 7, severidad: 'verde' })],
      generate: llmOk,
    });
    expect(metricas.llm_evitadas).toBe(1); // the verde row
    expect(metricas.json_ok).toBe(1);
    expect(metricas.json_fallidos).toBe(0);
  });

  it('template: evidence + per-type action, deterministic confidence', () => {
    const r = recomendacionTemplate(cand({ tipo: 'quiebre_sistemico', entidad_tipo: 'proveedor' }));
    expect(r.accion).toContain('supplier');
    expect(r.confianza).toBe(0.7);
    expect(r.impacto_estimado).toBe('Sin cuantificar');
    const md = narrativaTemplate(cand());
    expect(md).toContain('cobertura_dias');
    expect(md).toContain('###');
  });
});
