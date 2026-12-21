import { version } from '$app/env';
import type { FeedbackDevice, FeedbackThreadInfo, InstanceInfo } from '@ensydo/kernel/protocol';
import { randomUuid } from '@ensydo/kernel/uuid';
import { app } from './app.svelte';
import { getLocale } from './i18n';
import { appVersion } from './components/app/settings/version.svelte';
import {
  DEFAULT_SERVER,
  isBundled,
  isDesktop,
  isExtension,
  isNative,
  serverUrl,
  token,
} from './native/platform';
import { recentErrors } from './report';
import { setFeedbackWaiting } from './review-prompt';

/**
 * In-app feedback, the sender's side (ouzTWmji, designed in yXgpLgmS): Send feedback's sheet
 * writes here, Settings › Feedback reads here. Everything goes to the server that
 * takes feedback (`feedbackServer`: app.ensydo.com, never a self-hosted one), whatever server or
 * local mode the app uses, and only when the user taps Send. The device keeps a random reply
 * key; the server only its hash, and answers the threads of that key. Messages wait in an outbox
 * while offline. The app asks for replies at its start (at most every 6 hours) only while a
 * thread is open: no reply yet, or one in the last 30 days. After that it sends nothing again.
 */

/** Where the apps send feedback unless their build says otherwise */
const OFFICIAL = 'https://app.ensydo.com';
const KEY = 'ensydo:feedback-key';
const THREADS = 'ensydo:feedback-threads';
const OUTBOX = 'ensydo:feedback-outbox';
const SEEN = 'ensydo:feedback-seen';
const ASKED = 'ensydo:feedback-asked';
const ASK_EVERY_MS = 6 * 60 * 60_000;
const OPEN_FOR_MS = 30 * 24 * 60 * 60_000;

/** `failed`: the server refused it for good (an address it doesn't take, a thread it no longer has) */
export type ThreadStatus = 'waiting' | 'failed' | FeedbackThreadInfo['status'];
export interface Thread {
  id: string;
  status: ThreadStatus;
  fixedIn: string | null;
  createdAt: string;
  messages: {
    id: string;
    team: boolean;
    text: string;
    at: string;
    /** Still in the outbox */
    waiting?: boolean;
    /** Refused for good: it never went (kept, so its text isn't lost) */
    failed?: boolean;
    screenshot?: boolean;
    error?: boolean;
  }[];
}

/** A screenshot as sent: base64 of the picture */
export interface Screenshot {
  type: 'image/png' | 'image/jpeg' | 'image/webp';
  data: string;
}

/** A message waiting to be sent: a new thread's first, or an answer in one. */
type Outgoing = {
  at: string;
  text: string;
  error?: string;
  screenshot?: Screenshot;
} & (
  | {
      kind: 'thread';
      id: string;
      locale: string;
      mode: 'local' | 'synced';
      device?: FeedbackDevice;
      email?: string;
    }
  | { kind: 'answer'; thread: string; messageId: string }
);

/** The id an outgoing message has on the server */
const outId = (o: Outgoing) => (o.kind === 'thread' ? o.id : o.messageId);

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full (a big screenshot): it stays in memory until the app closes.
  }
}

const origin = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
};

/** The web: whether the server that served the page takes feedback itself (asked once). */
let ownServer: Promise<boolean> | null = null;

/**
 * Where feedback goes, '' for the page's own server. The apps: their default server. The web:
 * its own server if that takes feedback (app.ensydo.com, a test server), else
 * app.ensydo.com. Asked only when something is sent or a thread is open. Throws while the page's
 * server can't be asked (offline): never a guess that sends a test server's feedback elsewhere.
 */
export async function feedbackServer(): Promise<string> {
  const built = import.meta.env.VITE_FEEDBACK_SERVER as string | undefined;
  if (built) return origin(built);
  if (isBundled) return origin(DEFAULT_SERVER) || OFFICIAL;
  ownServer ??= fetch('/api/instance', { signal: AbortSignal.timeout(10_000) }).then(async (r) => {
    if (!r.ok) throw new Error(`instance: ${r.status}`);
    return !!((await r.json()) as InstanceInfo).feedback;
  });
  try {
    return (await ownServer) ? '' : OFFICIAL;
  } catch (err) {
    ownServer = null;
    throw err;
  }
}

/** Signed in on the server feedback goes to: the account goes along (and its email). */
async function signedInThere(server: string | null): Promise<boolean> {
  if (server === null || app.local || !app.me) return false;
  if (!isBundled) return server === '';
  return !!token() && origin(serverUrl()) === server;
}

function randomKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function platform(): { platform: string; device?: string } {
  const ua = navigator.userAgent;
  const android = /Android ([\d.]+);\s*([^;)]+?)(?:\s+Build\/|\))/.exec(ua);
  const kind = isNative
    ? 'Android app'
    : isDesktop
      ? 'desktop app'
      : isExtension
        ? 'extension'
        : 'web';
  if (android) {
    const model = android[2]!.trim();
    return {
      platform: `Android ${android[1]} (${kind})`,
      ...(model && model !== 'K' ? { device: model } : {}),
    };
  }
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Mac OS X/.test(ua)
      ? 'macOS'
      : /iPhone|iPad/.test(ua)
        ? 'iOS'
        : /CrOS/.test(ua)
          ? 'ChromeOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'unknown';
  const browser =
    /Firefox\/(\d+)/.exec(ua)?.[0] ??
    /Edg\/(\d+)/.exec(ua)?.[0] ??
    /Chrome\/(\d+)/.exec(ua)?.[0] ??
    /Version\/(\d+).*Safari/.exec(ua)?.[0]?.replace(/^Version/, 'Safari') ??
    '';
  return { platform: `${os}${browser ? `, ${browser.replace('/', ' ')}` : ''} (${kind})` };
}

/** What "Include device info" sends, as "See what's sent" shows it. No task content, no keys. */
export function deviceInfo(): FeedbackDevice {
  return {
    version: __APP_TAG__ || appVersion.served || version,
    ...platform(),
    language: `${getLocale()} (${navigator.language})`,
    errors: recentErrors(),
  };
}

/** Local or synced, and with which server (its host: the team knows app.ensydo.com's from others) */
export function feedbackMode(): { mode: 'local' | 'synced'; where: string } {
  if (app.local) return { mode: 'local', where: '' };
  const url = isBundled ? serverUrl() : location.origin;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
  return { mode: 'synced', where: origin(url) ? new URL(url).host : '' };
}

/** The account's email as the sheet shows it: its first letter, then dots */
export function maskEmail(email: string): string {
  const [name, domain] = email.split('@');
  return name && domain ? `${name[0]}•••@${domain}` : email;
}

class SendFeedback {
  /** The sheet: open, with the error a banner's Tell us attached */
  sheet = $state<{ open: boolean; error?: string; round: number }>({ open: false, round: 0 });
  threads = $state<Thread[]>(read<Thread[]>(THREADS, []));
  /** The newest team message each thread showed when it was last open */
  private seen = $state<Record<string, string>>(read(SEEN, {}));
  private outbox: Outgoing[] = read<Outgoing[]>(OUTBOX, []);
  /** The reply email line: whether replies reach the account's address */
  account = $state(false);
  private flushing: Promise<void> | null = null;
  private again = false;
  private started = false;
  /** Bumped by forget(): a try still out for the last person changes nothing of the next's */
  private generation = 0;

  /** Threads with a team message newer than the one last seen */
  unread = $derived(this.threads.filter((t) => this.isUnread(t.id)).length);

  /** The thread has a reply its sender hasn't opened yet */
  isUnread(id: string): boolean {
    const last = this.threads.find((t) => t.id === id)?.messages.findLast((m) => m.team)?.at;
    return !!last && last !== this.seen[id];
  }

  /** Opens the sheet, with a fresh form (`round`), the error attached if any */
  open(error?: string) {
    this.sheet = { open: true, round: this.sheet.round + 1, ...(error ? { error } : {}) };
    void this.checkAccount();
  }

  /** Whether "We reply here, and by email to …" applies (signed in where it goes) */
  async checkAccount() {
    this.account =
      !!app.me?.email && (await signedInThere(await feedbackServer().catch(() => null)));
  }

  /** Closes the sheet; its form stays as it was while it goes */
  close() {
    this.sheet = { ...this.sheet, open: false };
  }

  /** At the app's start, and when it comes online: what waits goes, replies are asked for. */
  start() {
    if (this.started) return;
    this.started = true;
    addEventListener('online', () => void this.flush());
    // Another tab sent, answered or got a reply: this one goes on from what it wrote, so neither
    // overwrites the other's outbox or threads.
    addEventListener('storage', (e: StorageEvent) => {
      if (e.key === THREADS) this.threads = read<Thread[]>(THREADS, []);
      else if (e.key === OUTBOX) this.outbox = read<Outgoing[]>(OUTBOX, []);
      else if (e.key === SEEN) this.seen = read(SEEN, {});
    });
    void this.flush().then(() => this.refresh());
  }

  private key(): string {
    let key = read<string | null>(KEY, null);
    if (!key) {
      key = randomKey();
      write(KEY, key);
    }
    return key;
  }

  /** Some thread waits for a reply, or had one in the last 30 days: replies are asked for. */
  private anyOpen(now = Date.now()): boolean {
    return this.threads.some((t) => {
      if (t.status === 'failed') return false;
      const last = t.messages.findLast((m) => m.team);
      return !last || now - Date.parse(last.at) < OPEN_FOR_MS;
    });
  }

  /** The thread's newest reply was seen (its dot goes). */
  markSeen(id: string) {
    const last = this.threads.find((t) => t.id === id)?.messages.findLast((m) => m.team)?.at;
    if (!last || this.seen[id] === last) return;
    this.seen = { ...this.seen, [id]: last };
    write(SEEN, this.seen);
  }

  private save() {
    write(THREADS, $state.snapshot(this.threads));
    write(OUTBOX, this.outbox.length ? this.outbox : null);
  }

  /** Sends a new thread (or keeps it for later, offline). */
  async send(msg: {
    text: string;
    error?: string;
    screenshot?: Screenshot;
    withDevice: boolean;
    email?: string;
  }): Promise<'sent' | 'waiting' | 'failed'> {
    const id = randomUuid();
    const at = new Date().toISOString();
    const { mode } = feedbackMode();
    const out: Outgoing = {
      kind: 'thread',
      id,
      at,
      text: msg.text,
      locale: getLocale(),
      mode,
      ...(msg.error ? { error: msg.error } : {}),
      ...(msg.screenshot ? { screenshot: msg.screenshot } : {}),
      ...(msg.withDevice ? { device: deviceInfo() } : {}),
      ...(msg.email ? { email: msg.email } : {}),
    };
    this.threads.unshift({
      id,
      status: 'waiting',
      fixedIn: null,
      createdAt: at,
      messages: [
        {
          id,
          team: false,
          text: msg.text,
          at,
          waiting: true,
          screenshot: !!msg.screenshot,
          error: !!msg.error,
        },
      ],
    });
    this.outbox.push(out);
    this.save();
    await this.flush();
    if (this.outbox.some((o) => o.kind === 'thread' && o.id === id)) return 'waiting';
    if (this.threads.find((t) => t.id === id)?.status !== 'failed') return 'sent';
    // Refused at once: the sheet still has the text and says so; no "not sent" thread besides.
    this.threads = this.threads.filter((t) => t.id !== id);
    this.save();
    return 'failed';
  }

  /** The sender answers in one of their threads. */
  async answer(thread: string, text: string): Promise<void> {
    const messageId = randomUuid();
    const at = new Date().toISOString();
    const t = this.threads.find((x) => x.id === thread);
    t?.messages.push({ id: messageId, team: false, text, at, waiting: true });
    this.outbox.push({ kind: 'answer', thread, messageId, at, text });
    this.save();
    await this.flush();
  }

  /** Whether something waits to be sent */
  get waiting(): boolean {
    return this.outbox.length > 0;
  }

  /**
   * Sends what waits, oldest first; stops at the first that doesn't go (offline). Asked again
   * while a try is out (it came online while the last one still hung): once more after it.
   */
  flush(): Promise<void> {
    if (this.flushing) {
      this.again = true;
      return this.flushing;
    }
    this.flushing = (async () => {
      do {
        this.again = false;
        await this.sendAll();
      } while (this.again && this.outbox.length);
    })().finally(() => (this.flushing = null));
    return this.flushing;
  }

  private async sendAll() {
    if (!this.outbox.length) return;
    let server: string;
    try {
      server = await feedbackServer();
    } catch {
      return; // Offline: it waits for the next try.
    }
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    // The account goes along where the app is signed in (the apps: their token).
    if (isBundled && (await signedInThere(server))) headers.authorization = `Bearer ${token()}`;
    const key = this.key();
    const generation = this.generation;
    while (this.outbox.length) {
      const o = this.outbox[0]!;
      const { kind, at: _at, ...rest } = o;
      const [path, body] =
        kind === 'thread'
          ? ['/api/feedback', { ...rest, key }]
          : [
              `/api/feedback/threads/${o.thread}`,
              {
                key,
                messageId: o.messageId,
                text: o.text,
                ...(o.error ? { error: o.error } : {}),
                ...(o.screenshot ? { screenshot: o.screenshot } : {}),
              },
            ];
      let res: Response;
      try {
        res = await fetch(`${server}${path}`, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          // Another server than the page's: no cookies (the sheet's account line says whose).
          credentials: server ? 'omit' : 'same-origin',
          signal: AbortSignal.timeout(60_000),
        });
      } catch {
        return; // Offline: it waits for the next try.
      }
      if (generation !== this.generation) return; // Logged out meanwhile
      // Too many, or the server is down: later.
      if (res.status === 429 || res.status >= 500) return;
      // Taken (2xx), or refused for good (another 4xx: it would never go): out of the outbox,
      // the refused one kept on the device as not sent.
      const failed = !res.ok;
      const id = outId(o);
      this.outbox = this.outbox.filter((x) => outId(x) !== id);
      for (const t of this.threads)
        for (const m of t.messages)
          if (m.id === id) {
            m.waiting = false;
            if (failed) m.failed = true;
            if (t.status === 'waiting' && kind === 'thread') t.status = failed ? 'failed' : 'sent';
          }
      this.save();
    }
  }

  /**
   * Asks for replies, only while a thread is open, and at most every `every` ms: 6 hours at the
   * app's start, a minute while Settings › Help is open. Never throws.
   */
  async refresh(every = ASK_EVERY_MS) {
    const key = read<string | null>(KEY, null);
    if (!key || !this.threads.length || !this.anyOpen()) return;
    if (Date.now() - read<number>(ASKED, 0) < every) return;
    const since = new Date().toISOString();
    try {
      const server = await feedbackServer();
      const res = await fetch(`${server}/api/feedback/replies`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key }),
        credentials: server ? 'omit' : 'same-origin',
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return;
      write(ASKED, Date.now());
      const { threads } = (await res.json()) as { threads: FeedbackThreadInfo[] };
      this.merge(threads, since);
    } catch {
      // Offline: the next start asks again.
    }
  }

  /**
   * The server's threads, with what it doesn't have yet kept: what waits in the outbox, what it
   * refused, and what went after the answer's snapshot was taken (`since`: sent while it was out).
   */
  private merge(remote: FeedbackThreadInfo[], since: string) {
    const pending = new Set(this.outbox.map(outId));
    const keep = (m: { id: string; at: string; waiting?: boolean; failed?: boolean }) =>
      (m.waiting && pending.has(m.id)) || m.failed || m.at >= since;
    const known = new Set(remote.map((t) => t.id));
    const local = this.threads.filter(
      (t) =>
        !known.has(t.id) && (pending.has(t.id) || t.status === 'failed' || t.createdAt >= since),
    );
    const merged: Thread[] = remote.map((t) => {
      const mine = this.threads.find((x) => x.id === t.id);
      const ids = new Set(t.messages.map((m) => m.id));
      const extra = mine?.messages.filter((m) => !ids.has(m.id) && keep(m)) ?? [];
      return { ...t, messages: [...t.messages, ...extra] };
    });
    this.threads = [...local, ...merged];
    this.save();
  }

  /** Logout (not local mode's): the next person on this device starts without them. */
  forget() {
    for (const k of [KEY, THREADS, OUTBOX, SEEN, ASKED]) write(k, null);
    this.generation++;
    this.threads = [];
    this.seen = {};
    this.outbox = [];
  }
}

export const sendFeedback = new SendFeedback();

/** Waits for our answer: not fixed, and the newest message is the sender's (outbox too) */
export const waitsForUs = (t: Thread) =>
  t.status !== 'fixed' && t.status !== 'failed' && t.messages.at(-1)?.team === false;

// No store review prompt while one of the sender's threads waits for our answer (BSEQ5pHl)
setFeedbackWaiting(() => sendFeedback.threads.some(waitsForUs));
