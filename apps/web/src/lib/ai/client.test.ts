import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { AiError, chat, findLocal, listModels, parseAnswer, type ModelSetup } from './client';
import {
  PROVIDERS,
  WEB_ORIGINS,
  homePlace,
  offered,
  onThisComputer,
  provider,
  reachable,
} from './providers';

const req = {
  system: 'sys',
  messages: [{ role: 'user' as const, content: 'Q?' }],
  schema: { type: 'object' },
};
const anthropic: ModelSetup = {
  provider: provider('anthropic'),
  base: 'https://api.anthropic.com',
  model: 'claude-opus-5-5',
  key: 'sk-a',
};
const openai: ModelSetup = {
  provider: provider('openai'),
  base: 'https://api.openai.com/v1/',
  model: 'gpt-x',
  key: 'sk-o',
};
const ollama: ModelSetup = {
  provider: provider('ollama'),
  base: 'http://localhost:11434/v1',
  model: 'llama',
  key: null,
};

function respond(body: unknown, status = 200) {
  const f = vi.fn(
    async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
  );
  vi.stubGlobal('fetch', f);
  return f;
}
const sent = (f: ReturnType<typeof respond>, i = 0) => {
  const [url, init] = f.mock.calls[i] as unknown as [string, RequestInit];
  return {
    url,
    headers: init.headers as Record<string, string>,
    body: init.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : null,
    init,
  };
};

afterEach(() => vi.unstubAllGlobals());

describe('Ask’s model client (cNWkU9Bm)', () => {
  it('asks Anthropic’s Messages API for JSON in the schema, with the key in its header only', async () => {
    const f = respond({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: '{"answer":"Hi","tasks":[],"make":[]}' }],
    });
    expect(await chat(anthropic, req)).toEqual({ answer: 'Hi', tasks: [], make: [] });
    const s = sent(f);
    expect(s.url).toBe('https://api.anthropic.com/v1/messages');
    expect(s.headers['x-api-key']).toBe('sk-a');
    expect(s.headers['anthropic-dangerous-direct-browser-access']).toBe('true');
    expect(s.headers['anthropic-version']).toBeTruthy();
    expect(s.body).toMatchObject({
      model: 'claude-opus-5-5',
      system: 'sys',
      messages: req.messages,
      output_config: { format: { type: 'json_schema', schema: req.schema } },
    });
    expect(JSON.stringify(s.body)).not.toContain('sk-a');
    expect(s.init.credentials).toBe('omit');
    // The key and the tasks go to this address only, not where it may point to
    expect(s.init.redirect).toBe('error');
  });

  it('asks OpenAI-compatible servers for a strict json_schema, the system prompt first', async () => {
    const f = respond({ choices: [{ message: { content: '```json\n{"answer":"Yo"}\n```' } }] });
    expect(await chat(openai, req)).toEqual({ answer: 'Yo' });
    const s = sent(f);
    expect(s.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(s.headers.authorization).toBe('Bearer sk-o');
    expect(s.body).toMatchObject({
      messages: [{ role: 'system', content: 'sys' }, ...req.messages],
      response_format: { type: 'json_schema', json_schema: { strict: true, schema: req.schema } },
    });
    // OpenAI's reasoning models take only max_completion_tokens; other servers know max_tokens
    expect(s.body).toHaveProperty('max_completion_tokens');
    expect(s.body).not.toHaveProperty('max_tokens');
    const g = respond({ choices: [{ message: { content: '{}' } }] });
    await chat(ollama, req);
    expect(sent(g).body).toHaveProperty('max_tokens');
    expect(sent(g).headers.authorization).toBeUndefined();
  });

  it('says what went wrong', async () => {
    const kind = async (s: ModelSetup) =>
      chat(s, req).then(
        () => 'ok',
        (e: unknown) => (e instanceof AiError ? e.kind : 'other'),
      );
    respond({ error: { message: 'invalid x-api-key' } }, 401);
    expect(await kind(anthropic)).toBe('key');
    respond({ error: { message: 'model: nope' } }, 404);
    expect(await kind(anthropic)).toBe('model');
    // A 400 naming the model isn't a wrong model (max_tokens too high for it, say)
    respond({ error: { message: 'max_tokens: 8192 > 4096, the maximum for this model' } }, 400);
    expect(await kind(anthropic)).toBe('server');
    respond({ error: 'slow down' }, 429);
    expect(await kind(openai)).toBe('rate');
    respond('boom', 500);
    expect(await kind(openai)).toBe('server');
    respond({ stop_reason: 'refusal', content: [] });
    expect(await kind(anthropic)).toBe('answer');
    respond({ stop_reason: 'max_tokens', content: [] });
    expect(await kind(anthropic)).toBe('answer');
    respond({ choices: [{ finish_reason: 'length', message: { content: '{' } }] });
    expect(await kind(openai)).toBe('answer');
    respond({ choices: [{ message: { content: 'not json' } }] });
    expect(await kind(openai)).toBe('answer');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    expect(await kind(ollama)).toBe('unreachable');
    expect(() => parseAnswer('')).toThrow(AiError);
  });

  it('lists models, and finds a home computer’s servers only where they answer', async () => {
    const f = respond({ data: [{ id: 'a' }, { id: 'b' }, {}] });
    expect(await listModels(anthropic)).toEqual(['a', 'b']);
    expect(sent(f).url).toBe('https://api.anthropic.com/v1/models?limit=100');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.startsWith('http://localhost:1234')) throw new TypeError('refused');
        return new Response(JSON.stringify({ data: [{ id: 'llama3' }] }));
      }),
    );
    const found = await findLocal([provider('ollama'), provider('lmstudio')]);
    expect(found.map((x) => [x.provider.id, x.models])).toEqual([['ollama', ['llama3']]]);
  });
});

describe('where Ask may send', () => {
  it('the web app: only the named clouds and this computer’s Ollama and LM Studio', () => {
    expect(reachable('https://api.anthropic.com', false)).toBe(true);
    expect(reachable('http://localhost:11434/v1', false)).toBe(true);
    expect(reachable('http://desk.home.arpa:11434/v1', false)).toBe(false);
    expect(reachable('https://my.server/v1', false)).toBe(false);
    expect(reachable('not a url', false)).toBe(false);
    expect(reachable('https://my.server/v1', true)).toBe(true);
    expect(reachable('ftp://x', true)).toBe(false);
    expect(offered(false).map((p) => p.id)).not.toContain('other');
    expect(offered(true)).toHaveLength(PROVIDERS.length);
    // Every provider's own address is one the web app may reach ("Other" has none)
    for (const p of PROVIDERS.filter((x) => x.base))
      expect(reachable(p.base, false), p.id).toBe(true);
  });

  it('matches the web app’s Content-Security-Policy (the server’s static_files.rs)', () => {
    const src = readFileSync(
      new URL('../../../../../crates/ensydo-server/src/static_files.rs', import.meta.url),
      'utf8',
    );
    const listed = /AI_ORIGINS: \[&str; \d+\] = \[([\s\S]*?)\]/.exec(src)![1]!.match(/"[^"]+"/g)!;
    expect(listed.map((s) => s.slice(1, -1))).toEqual([...WEB_ORIGINS]);
  });

  it('tells this computer from another on the network', () => {
    expect(onThisComputer('http://localhost:11434/v1')).toBe(true);
    expect(onThisComputer('http://127.0.0.1:1234/v1')).toBe(true);
    expect(onThisComputer('http://desk.home.arpa:11434/v1')).toBe(false);
    expect(onThisComputer('nope')).toBe(false);
  });

  it.each([
    ['http://localhost:11434/v1', 'this'],
    ['https://[::1]/v1', 'this'],
    ['http://10.1.2.20:11434/v1', 'network'],
    ['https://172.16.0.9/v1', 'network'],
    ['https://[fd00::5]/v1', 'network'],
    ['https://[fe80::5]/v1', 'network'],
    ['https://[fc0::5]/v1', 'elsewhere'],
    // Not the person's network, or a name nobody looked up (bVpLkmST)
    ['https://172.32.0.9/v1', 'elsewhere'],
    ['https://93.184.216.34/v1', 'elsewhere'],
    ['https://[2606:2800:220:1::1]/v1', 'elsewhere'],
    ['https://models.example.com/v1', 'elsewhere'],
    ['http://desk.home.arpa:11434/v1', 'elsewhere'],
    ['nope', 'elsewhere'],
  ])('the consent says where %s is: %s', (base, place) => expect(homePlace(base)).toBe(place));
});
