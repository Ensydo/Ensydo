import { afterEach, describe, expect, it, vi } from 'vitest';
import { sendKept } from './ask.svelte';
import type { ModelSetup } from './client';
import { provider } from './providers';

vi.mock('../app.svelte', () => ({ app: { db: null } }));

const setup: ModelSetup = {
  provider: provider('ollama'),
  base: 'http://localhost:11434/v1',
  model: 'm',
  key: null,
};

afterEach(() => vi.unstubAllGlobals());

describe('a request only goes out once it’s kept (bVpLkmST)', () => {
  it('sends nothing without an open account to keep it in', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    const request = { system: 's', messages: [], schema: {} };
    await expect(sendKept(setup, request, new AbortController().signal)).rejects.toMatchObject({
      name: 'AiError',
      kind: 'unreachable',
    });
    expect(f).not.toHaveBeenCalled();
  });
});
