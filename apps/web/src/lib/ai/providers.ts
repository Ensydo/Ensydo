/**
 * Where Ask's model runs (plan RDDu4kBq, cNWkU9Bm): never on an Ensydo server. A home computer
 * (Ollama, LM Studio: this one or another on the network), or a cloud API with the user's own key
 * (the named ones, or "Other", any OpenAI-compatible server: only in the apps, since the web
 * app's Content-Security-Policy names the hosts it may reach, the server's static_files.rs).
 */
export type ProviderId = 'anthropic' | 'openai' | 'mistral' | 'ollama' | 'lmstudio' | 'other';

export interface Provider {
  id: ProviderId;
  /** Shown as is (product names aren't translated) */
  name: string;
  /** Its API, with the OpenAI-compatible ones' `/v1` (the requests add `/chat/completions`) */
  base: string;
  /** Speaks Anthropic's Messages API (else OpenAI's chat completions) */
  anthropic?: boolean;
  /** Sends tasks off this person's computers: the full consent sheet, else the lighter one */
  cloud: boolean;
  /** Needs an API key (a home computer's may take a token: optional) */
  key: 'required' | 'optional' | 'none';
  /** Its address can be changed (another computer on the network, another server) */
  editableBase: boolean;
  /** Suggested when the server lists no models (or before it's asked) */
  model: string;
  /** Where to get a key */
  keysUrl?: string;
}

export const PROVIDERS: readonly Provider[] = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    base: 'https://api.anthropic.com',
    anthropic: true,
    cloud: true,
    key: 'required',
    editableBase: false,
    model: 'claude-opus-5-5',
    keysUrl: 'https://console.anthropic.com/settings/keys',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    base: 'https://api.openai.com/v1',
    cloud: true,
    key: 'required',
    editableBase: false,
    model: '',
    keysUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'mistral',
    name: 'Mistral',
    base: 'https://api.mistral.ai/v1',
    cloud: true,
    key: 'required',
    editableBase: false,
    model: 'mistral-large-latest',
    keysUrl: 'https://console.mistral.ai/api-keys',
  },
  {
    id: 'ollama',
    name: 'Ollama',
    base: 'http://localhost:11434/v1',
    cloud: false,
    key: 'optional',
    editableBase: true,
    model: '',
  },
  {
    id: 'lmstudio',
    name: 'LM Studio',
    base: 'http://localhost:1234/v1',
    cloud: false,
    key: 'optional',
    editableBase: true,
    model: '',
  },
  {
    id: 'other',
    name: 'Other',
    base: '',
    cloud: true,
    key: 'optional',
    editableBase: true,
    model: '',
  },
];

export const provider = (id: ProviderId): Provider => PROVIDERS.find((p) => p.id === id)!;

/**
 * The origins the web app may send to (its Content-Security-Policy's connect-src, kept in step by
 * a test): the named clouds and a home computer's Ollama and LM Studio on this computer. A browser
 * page can't reach another computer's plain-http server anyway (mixed content).
 */
export const WEB_ORIGINS = [
  'https://api.anthropic.com',
  'https://api.openai.com',
  'https://api.mistral.ai',
  'http://localhost:11434',
  'http://127.0.0.1:11434',
  'http://localhost:1234',
  'http://127.0.0.1:1234',
] as const;

/** Whether this page may reach `base` (the apps reach any server; the web app only its list) */
export function reachable(base: string, app: boolean): boolean {
  if (app) return /^https?:\/\//.test(base);
  try {
    return (WEB_ORIGINS as readonly string[]).includes(new URL(base).origin);
  } catch {
    return false;
  }
}

/** The providers offered here: "Other" only in the apps */
export const offered = (app: boolean): Provider[] =>
  PROVIDERS.filter((p) => app || p.id !== 'other');

/**
 * Whether a home computer's address is this computer: the lighter consent sheet says "this
 * computer", else "a computer on your network" (still the person's own: no cloud sheet).
 */
export function onThisComputer(base: string): boolean {
  try {
    const host = new URL(base).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  } catch {
    return false;
  }
}

/** A base address's host, as shown (as typed when it isn't a URL) */
export const hostOf = (base: string) => {
  try {
    return new URL(base).host;
  } catch {
    return base;
  }
};
