import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The Android app (t0eCIQXR): plain http to a home computer goes through LocalNetworkPlugin. */
const native = vi.hoisted(() => ({
  request: vi.fn(),
  cancel: vi.fn(async () => {}),
  scan: vi.fn(),
}));
vi.mock('../native/platform', () => ({ isNative: true, isBackground: false }));
vi.mock('@capacitor/core', () => ({ registerPlugin: () => native }));

const { chat, listModels, AiError } = await import('./client');
const { lanAllowed, lanFetch, privateHost, scanWifi } = await import('./lan');
const { provider } = await import('./providers');

const home = {
  provider: provider('ollama'),
  base: 'http://10.1.2.20:11434/v1/',
  model: 'llama',
  key: 'tok',
};
const req = {
  system: 'sys',
  messages: [{ role: 'user' as const, content: 'Q?' }],
  schema: { type: 'object' },
};
const reply = (answer: unknown) =>
  JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] });

beforeEach(() => {
  native.request.mockReset();
  native.cancel.mockClear();
  native.scan.mockReset();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{"data":[{"id":"cloud"}]}')),
  );
});

describe('requests from the Android app', () => {
  it('sends plain http through the app, with its headers and body, never through fetch', async () => {
    native.request.mockResolvedValue({ status: 200, body: reply({ answer: 'hi' }) });
    expect(await chat(home, req)).toEqual({ answer: 'hi' });
    expect(fetch).not.toHaveBeenCalled();
    const sent = native.request.mock.calls[0]![0] as {
      url: string;
      method: string;
      headers: Record<string, string>;
      body: string;
    };
    expect(sent.url).toBe('http://10.1.2.20:11434/v1/chat/completions');
    expect(sent.method).toBe('POST');
    expect(sent.headers.authorization).toBe('Bearer tok');
    expect(JSON.parse(sent.body).model).toBe('llama');
  });

  it('keeps https (the clouds) on fetch', async () => {
    expect(
      await listModels({
        provider: provider('openai'),
        base: 'https://api.openai.com/v1',
        model: '',
        key: 'k',
      }),
    ).toEqual(['cloud']);
    expect(native.request).not.toHaveBeenCalled();
  });

  it('reads the reply’s status as fetch would: a wrong token, a missing model', async () => {
    native.request.mockResolvedValue({ status: 401, body: '{"error":"bad token"}' });
    await expect(listModels(home)).rejects.toMatchObject({ kind: 'key', message: 'bad token' });
    native.request.mockResolvedValue({ status: 404, body: '{"error":{"message":"no llama"}}' });
    await expect(chat(home, req)).rejects.toMatchObject({ kind: 'model' });
  });

  it('a computer that doesn’t answer, or an address the app refuses, is unreachable', async () => {
    native.request.mockRejectedValue(new Error('connect timed out'));
    const e = await listModels(home).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AiError);
    expect(e).toMatchObject({ kind: 'unreachable', message: 'connect timed out' });
  });

  it('Ask closed: stops waiting, and the app closes that request’s connection', async () => {
    native.request.mockReturnValue(new Promise(() => {}));
    const ctl = new AbortController();
    const asked = chat(home, req, ctl.signal);
    await vi.waitFor(() => expect(native.request).toHaveBeenCalled());
    ctl.abort();
    await expect(asked).rejects.toMatchObject({ name: 'AbortError' });
    const { id } = native.request.mock.calls[0]![0] as { id: string };
    expect(id).toBeTruthy();
    expect(native.cancel).toHaveBeenCalledWith({ id });
  });

  it('a reply without a body (204) is read, not taken for an unreachable computer', async () => {
    native.request.mockResolvedValue({ status: 204, body: '' });
    const r = await lanFetch('http://10.1.2.20:11434/v1/x', { method: 'POST', body: '{}' });
    expect(r.status).toBe(204);
  });

  it('the phone itself (Ollama in a terminal app) stays on fetch: the WebView allows loopback', async () => {
    const local = { ...home, base: 'http://localhost:11434/v1' };
    await listModels(local);
    expect(fetch).toHaveBeenCalled();
    expect(native.request).not.toHaveBeenCalled();
  });
});

describe('which addresses', () => {
  it('plain http only to this network; https anywhere', () => {
    for (const ok of [
      'http://10.1.2.20:11434/v1',
      'http://10.0.0.5:1234/v1',
      'http://172.20.1.1:11434/v1',
      'http://100.101.2.3:11434/v1',
      'http://[fd00::5]:11434/v1',
      'http://my-pc.local:11434/v1',
      'https://example.com/v1',
    ])
      expect(lanAllowed(ok), ok).toBe(true);
    for (const no of ['http://8.8.8.8:11434/v1', 'http://172.32.0.1/v1', 'http://[2001:db8::1]/v1'])
      expect(lanAllowed(no), no).toBe(false);
    expect(privateHost('169.254.3.4')).toBe(true);
  });
});

describe('Find on your Wi-Fi', () => {
  it('names what answers on Ollama’s and LM Studio’s ports as addresses to set up', async () => {
    native.scan.mockResolvedValue({
      network: 'local',
      address: '10.1.2.37',
      hosts: [
        { host: '10.1.2.20', port: 11434 },
        { host: '10.1.2.21', port: 1234 },
      ],
    });
    const r = await scanWifi();
    expect(native.scan).toHaveBeenCalledWith({ ports: [1234, 11434] });
    expect(r).toEqual({
      network: 'local',
      found: [
        { provider: provider('ollama'), base: 'http://10.1.2.20:11434/v1' },
        { provider: provider('lmstudio'), base: 'http://10.1.2.21:1234/v1' },
      ],
    });
  });

  it('says when the phone isn’t on a Wi-Fi or the local network was refused', async () => {
    native.scan.mockResolvedValue({ network: 'other', hosts: [] });
    expect(await scanWifi()).toEqual({ network: 'other' });
    native.scan.mockResolvedValue({ network: 'denied', hosts: [] });
    expect(await scanWifi()).toEqual({ network: 'denied' });
  });
});
