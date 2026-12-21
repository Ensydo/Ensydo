import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

describe('KDF worker', () => {
  afterEach(() => vi.unstubAllGlobals());
  // Importing the module (Argon2id, instrumented for coverage) took over 20 s on a busy machine:
  // the first test timed out, and its import, finishing late, made a worker in the second
  // (Zvf5nZKB's landings). Loaded once ahead, outside the tests' own time.
  beforeAll(async () => {
    await import('./kdf');
    await import('@ensydo/kernel');
  }, 180_000);

  it('rejects instead of hanging when the worker crashes', async () => {
    class CrashingWorker {
      onerror: ((e: { preventDefault?: () => void }) => void) | null = null;
      onmessage = null;
      onmessageerror = null;
      postMessage() {
        setTimeout(() => this.onerror?.({}), 0);
      }
      terminate() {}
    }
    vi.stubGlobal('Worker', CrashingWorker);
    const { unwrapInWorker } = await import('./kdf');
    const blob = {
      v: 2 as const,
      passphrase: {
        kdf: { alg: 'argon2id13' as const, opslimit: 1, memlimit: 8192 },
        salt: '',
        nonce: '',
        ciphertext: '',
      },
      recovery: { nonce: '', ciphertext: '' },
    };
    await expect(unwrapInWorker(blob, 'x')).rejects.toThrow("Unlocking didn't work");
  }, 20_000);

  it('says what to do when the device lacks the memory, and ends each worker after its answer', async () => {
    vi.resetModules();
    const made: AnsweringWorker[] = [];
    class AnsweringWorker {
      onerror = null;
      onmessage: ((e: { data: unknown }) => void) | null = null;
      onmessageerror = null;
      ended = false;
      constructor() {
        made.push(this);
      }
      postMessage(req: { id: number }) {
        const answer = {
          id: req.id,
          ok: false,
          wrongPassphrase: false,
          noMemory: true,
          message: 'x',
        };
        setTimeout(() => this.onmessage?.({ data: answer }), 0);
      }
      terminate() {
        this.ended = true;
      }
    }
    vi.stubGlobal('Worker', AnsweringWorker);
    const { loginKeysInWorker } = await import('./kdf');
    const { KdfMemoryError, PARAMS_BEFORE } = await import('@ensydo/kernel');
    const derive = () => loginKeysInWorker('a@example.com', 'x', PARAMS_BEFORE);
    const failed = await derive().catch((err: unknown) => err);
    expect(failed).toBeInstanceOf(KdfMemoryError);
    expect((failed as Error).message).toMatch(/recovery key, a passkey or another device/);
    // WebAssembly memory never shrinks: the worker that ran Argon2id is gone, the next is new.
    expect(made.map((w) => w.ended)).toEqual([true]);
    await derive().catch(() => {});
    expect(made.map((w) => w.ended)).toEqual([true, true]);
  }, 20_000);
});
