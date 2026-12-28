// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import {
  embed,
  generate,
  listModels,
  ollamaEmbedModel,
  ollamaModel,
  OllamaError,
  ping,
  tryGenerate,
} from './ollama.js';

const ENV_KEYS = ['OLLAMA_URL', 'OLLAMA_MODEL', 'EMBED_MODEL', 'OLLAMA_TIMEOUT_MS'];
let saved;

beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

// Local stub: records requests, responds via the handler table.
const stubOllama = async (handler) => {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      calls.push({ url: req.url, body: JSON.parse(body || '{}') });
      handler(req, res, calls.length);
    });
  });
  await new Promise((r) => server.listen(0, r));
  return {
    calls,
    url: `http://localhost:${server.address().port}`,
    close: () => {
      server.closeAllConnections?.();
      server.close();
    },
  };
};

describe('ollama client (SPEC-03.3)', () => {
  it('generate maps text + token counters', async () => {
    const stub = await stubOllama((req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          response: 'hola',
          model: 'qwen3:8b',
          prompt_eval_count: 12,
          eval_count: 30,
        }),
      );
    });
    try {
      process.env.OLLAMA_URL = stub.url;
      const r = await generate(null, 'decí hola');
      expect(r).toEqual({
        text: 'hola',
        model: 'qwen3:8b',
        tokensIn: 12,
        tokensOut: 30,
      });
      const call = stub.calls[0];
      expect(call.url).toBe('/api/generate');
      expect(call.body).toMatchObject({
        model: 'qwen3:8b',
        prompt: 'decí hola',
        stream: false,
      });
    } finally {
      stub.close();
    }
  });

  it('generate forwards format/options and an explicit model', async () => {
    const stub = await stubOllama((req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ response: '{}' }));
    });
    try {
      process.env.OLLAMA_URL = stub.url;
      await generate('custom:1b', 'p', {
        format: 'json',
        options: { temperature: 0.1, num_predict: 50 },
      });
      expect(stub.calls[0].body).toMatchObject({
        model: 'custom:1b',
        format: 'json',
        options: { temperature: 0.1, num_predict: 50 },
      });
    } finally {
      stub.close();
    }
  });

  it('retries ×1 on transient failures and then succeeds', async () => {
    const stub = await stubOllama((req, res, n) => {
      if (n === 1) {
        res.statusCode = 500;
        res.end();
        return;
      }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ response: 'ok' }));
    });
    try {
      process.env.OLLAMA_URL = stub.url;
      const r = await generate(null, 'p');
      expect(r.text).toBe('ok');
      expect(stub.calls).toHaveLength(2);
    } finally {
      stub.close();
    }
  });

  it('does not retry 4xx', async () => {
    const stub = await stubOllama((req, res) => {
      res.statusCode = 404;
      res.end();
    });
    try {
      process.env.OLLAMA_URL = stub.url;
      await expect(generate(null, 'p')).rejects.toMatchObject({
        name: 'OllamaError',
        status: 404,
      });
      expect(stub.calls).toHaveLength(1);
    } finally {
      stub.close();
    }
  });

  it('throws OllamaError (status null) when the server is unreachable', async () => {
    process.env.OLLAMA_URL = 'http://127.0.0.1:1';
    const err = await generate(null, 'p').catch((e) => e);
    expect(err).toBeInstanceOf(OllamaError);
    expect(err.status).toBeNull();
  });

  it('aborts on OLLAMA_TIMEOUT_MS', async () => {
    const stub = await stubOllama((req, res) => {
      setTimeout(() => res.end('{"response":"late"}'), 400);
    });
    try {
      process.env.OLLAMA_URL = stub.url;
      process.env.OLLAMA_TIMEOUT_MS = '50';
      const err = await generate(null, 'p', { retries: 0 }).catch((e) => e);
      expect(err).toBeInstanceOf(OllamaError);
      expect(err.status).toBeNull();
    } finally {
      stub.close();
    }
  });

  it('embed returns one vector per input text', async () => {
    const stub = await stubOllama((req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          embeddings: [Array(768).fill(0.1), Array(768).fill(0.2)],
        }),
      );
    });
    try {
      process.env.OLLAMA_URL = stub.url;
      const vectors = await embed(null, ['uno', 'dos']);
      expect(vectors).toHaveLength(2);
      expect(vectors[0]).toHaveLength(768);
      const call = stub.calls[0];
      expect(call.url).toBe('/api/embed');
      expect(call.body).toMatchObject({
        model: ollamaEmbedModel(),
        input: ['uno', 'dos'],
      });
    } finally {
      stub.close();
    }
  });

  it('tryGenerate never throws — llm:false when Ollama is down', async () => {
    process.env.OLLAMA_URL = 'http://127.0.0.1:1';
    const r = await tryGenerate(null, 'p');
    expect(r).toMatchObject({ llm: false, text: null, tokensIn: 0, tokensOut: 0 });
    expect(r.model).toBe(ollamaModel());
  });

  it('tryGenerate returns llm:true + text when Ollama answers', async () => {
    const stub = await stubOllama((req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ response: 'narrativa', eval_count: 7 }));
    });
    try {
      process.env.OLLAMA_URL = stub.url;
      const r = await tryGenerate(null, 'p');
      expect(r).toMatchObject({ llm: true, text: 'narrativa', tokensOut: 7 });
    } finally {
      stub.close();
    }
  });

  it('listModels + ping reflect the server state', async () => {
    const stub = await stubOllama((req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({ models: [{ name: 'qwen3:8b' }, { name: 'nomic-embed-text' }] }),
      );
    });
    try {
      process.env.OLLAMA_URL = stub.url;
      expect(await listModels()).toEqual(['qwen3:8b', 'nomic-embed-text']);
      expect(await ping()).toBe(true);
    } finally {
      stub.close();
    }
    process.env.OLLAMA_URL = 'http://127.0.0.1:1';
    expect(await ping()).toBe(false);
  });
});
