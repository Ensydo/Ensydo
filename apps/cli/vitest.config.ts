import { accessSync, constants } from 'node:fs';
import { defineConfig } from 'vitest/config';

/**
 * Where Linux keeps files in memory. The tests' databases go there: each new one is flushed to the
 * disk about eight times, and on a CI runner with a busy disk that took longer than a test may
 * (xDzlhfj8). No test here is about what survives a power cut.
 */
const MEMORY = '/dev/shm';
const inMemory = () => {
  try {
    accessSync(MEMORY, constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

export default defineConfig({
  // os.tmpdir() reads it.
  test: { env: inMemory() ? { TMPDIR: MEMORY } : {} },
});
