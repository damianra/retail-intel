// Prompt builder for narrar-recomendaciones (SPEC-05): numeric
// evidence + cited RAG chunks in, contract JSON out. The model never
// recomputes numbers — it explains them.

export function promptNarrativa(candidato, contexto) {
  const evidencia = candidato.evidencia
    .map((e) => `- ${e.metrica}: ${e.valor}`)
    .join('\n');
  return `Sos el analista de supply-chain de un supermercado argentino. Narrá UNA recomendación a partir de la evidencia numérica (ya calculada por código — no la recalculés ni la cambies) y del conocimiento citado.

Candidato: ${candidato.entidad_nombre}
Tipo: ${candidato.tipo} · Severidad: ${candidato.severidad}
Entidad: ${candidato.entidad_tipo} #${candidato.entidad_id}

Evidencia (métricas del sistema, ventana de 90 días):
${evidencia}

Conocimiento recuperado:
${contexto || '(sin contexto)'}

Respondé SOLO un objeto JSON con EXACTAMENTE estas claves:
{"titulo": "…(≤200 chars, nombre del SKU/entidad + patrón)", "accion": "…(acción concreta con parámetros)", "impacto_estimado": "…(unidades o $ en juego, de la evidencia)", "confianza": 0.0-1.0, "narrativa_md": "…(markdown en español: hallazgo → causa probable → acción → impacto, citá las fuentes con [slug §chunk] cuando uses el conocimiento)"}`;
}
