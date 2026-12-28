// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const runner = join(__dirname, 'run-eval.js');

// The --template mode is fully deterministic (no Ollama, no DB):
// detection accuracy + template narrative scoring must be perfect —
// a regression in the contract breaks this suite.
describe('npm run eval (SPEC-10.1)', () => {
  it('--template reports per-field accuracy at 100%', () => {
    const out = execFileSync('node', [runner, '--template'], {
      cwd: join(__dirname, '../..'),
      encoding: 'utf8',
      env: { ...process.env, EVAL_GATE: undefined },
    });
    expect(out).toContain('12 golden cases');
    expect(out).toMatch(/tipo\s+100%/);
    expect(out).toMatch(/severidad\s+100%/);
    expect(out).toMatch(/accion\s+100%/);
    expect(out).toContain('Overall: 100.0%');
    expect(out).toContain('PASS');
  });

  it('exits non-zero below an impossible gate', () => {
    try {
      execFileSync('node', [runner, '--template'], {
        cwd: join(__dirname, '../..'),
        encoding: 'utf8',
        env: { ...process.env, EVAL_GATE: '1.01' },
      });
      expect.unreachable('gate should fail');
    } catch (e) {
      expect(e.status).toBe(1);
      expect(e.stdout).toContain('FAIL');
    }
  });
});
