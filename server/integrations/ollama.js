// SPEC-03.3 — shared Ollama client for the analyst graph and the
// RAG reindex. generate() returns text + token counters (they feed
// corridas.llm_llamadas/tokens_*); embed() returns vectors sized for
// knowledge_chunks.embedding (nomic-embed-text → 768 dims).
//
// Config is read per call (OLLAMA_URL, OLLAMA_MODEL, EMBED_MODEL,
// OLLAMA_TIMEOUT_MS) — same convention as competencia-dwh.js: the
// model can be swapped without restart and tests can point at stubs.
//
// Failure semantics: generate/embed throw OllamaError after retry ×1
// (transient failures only: network, timeout, 429, 5xx — 4xx fails
// fast). The narrate step calls tryGenerate(), which never throws —
// on failure it returns {llm:false} and the run persists the
// template narrative with metadata.llm=false and llm_llamadas=0.
const cfg = () => ({
  url: process.env.OLLAMA_URL || 'http://localhost:11434',
  model: process.env.OLLAMA_MODEL || 'qwen3:8b',
  embedModel: process.env.EMBED_MODEL || 'nomic-embed-text',
  timeoutMs: Number(process.env.OLLAMA_TIMEOUT_MS) || 30_000,
});

export const ollamaModel = () => cfg().model;
export const ollamaEmbedModel = () => cfg().embedModel;

export class OllamaError extends Error {
  constructor(message, { status = null, cause } = {}) {
    super(message, { cause });
    this.name = 'OllamaError';
    this.status = status; // null = network/timeout (no HTTP response)
  }
}

const retryable = (err) =>
  err.status === null || err.status === 429 || err.status >= 500;

async function rawPost(path, body, timeoutMs) {
  let res;
  try {
    res = await fetch(`${cfg().url}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new OllamaError(`Ollama unreachable (${err.name})`, { cause: err });
  }
  if (!res.ok) {
    throw new OllamaError(`Ollama ${path} answered ${res.status}`, {
      status: res.status,
    });
  }
  return res.json();
}

async function post(path, body, { timeoutMs, retries = 1 } = {}) {
  const t = timeoutMs ?? cfg().timeoutMs;
  for (let attempt = 0; ; attempt++) {
    try {
      return await rawPost(path, body, t);
    } catch (err) {
      if (attempt >= retries || !retryable(err)) throw err;
    }
  }
}

// generate(model, prompt, opts) — model null → OLLAMA_MODEL default.
// opts.format ('json') and opts.options (temperature, num_predict,
// think...) pass straight through to the Ollama request.
export async function generate(
  model,
  prompt,
  { format, options, timeoutMs, retries } = {},
) {
  const m = model ?? cfg().model;
  const r = await post(
    '/api/generate',
    {
      model: m,
      prompt,
      stream: false,
      ...(format ? { format } : {}),
      ...(options ? { options } : {}),
    },
    { timeoutMs, retries },
  );
  return {
    text: r.response ?? '',
    model: r.model ?? m,
    tokensIn: r.prompt_eval_count ?? 0,
    tokensOut: r.eval_count ?? 0,
  };
}

// embed(model, textos[]) → number[][] aligned with `textos` — model
// null → EMBED_MODEL default.
export async function embed(model, textos, { timeoutMs, retries } = {}) {
  const input = Array.isArray(textos) ? textos : [textos];
  const r = await post(
    '/api/embed',
    { model: model ?? cfg().embedModel, input },
    { timeoutMs, retries },
  );
  if (!Array.isArray(r.embeddings) || r.embeddings.length !== input.length) {
    throw new OllamaError('Ollama /api/embed: malformed embeddings');
  }
  return r.embeddings;
}

// Narrate-step entry point: never throws. llm:true counts toward
// corridas.llm_llamadas + tokens_*; llm:false → template narrative.
export async function tryGenerate(model, prompt, opts) {
  try {
    return { llm: true, ...(await generate(model, prompt, opts)) };
  } catch {
    return {
      llm: false,
      text: null,
      model: model ?? cfg().model,
      tokensIn: 0,
      tokensOut: 0,
    };
  }
}

// Names of pulled models — the agent's preflight checks that the
// configured model is actually there before burning a run.
export async function listModels({ timeoutMs = 5_000 } = {}) {
  let res;
  try {
    res = await fetch(`${cfg().url}/api/tags`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new OllamaError(`Ollama unreachable (${err.name})`, { cause: err });
  }
  if (!res.ok) {
    throw new OllamaError(`Ollama /api/tags answered ${res.status}`, {
      status: res.status,
    });
  }
  const { models = [] } = await res.json();
  return models.map((m) => m.name);
}

export async function ping() {
  try {
    await listModels();
    return true;
  } catch {
    return false;
  }
}
