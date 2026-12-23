import { isNative } from './native/platform';
import { intlLocale } from './i18n';

/**
 * Speaking a new task's title: the phone's speech recognizer in the Android app (VoicePlugin.kt),
 * the browser's (Web Speech) elsewhere. Ensydo only ever gets the text, never the recording.
 *
 * Where the speech is turned into text, as far as the app can tell, for the explanation shown
 * before the first use: `device` the phone's on-device recognizer has the language (nothing
 * leaves the phone); `service` the phone's usual recognizer, named (on the phone or online
 * depends on its settings); `phone` the same, unnamed; `google` Chrome (Google's servers);
 * `browser` another browser's.
 */
export type VoiceWhere = 'device' | 'service' | 'phone' | 'google' | 'browser';

export interface VoiceInfo {
  where: VoiceWhere;
  /** With `service`: the recognizer app's name ("Speech Recognition and Synthesis from Google") */
  service?: string;
}

/** Why listening ended: stopped (a tap, the card closing), the speaker went quiet, or not at all. */
export type VoiceEnd = 'stopped' | 'silence' | 'denied' | 'language' | 'failed';

interface Session {
  /** What's been heard so far in this go, finished parts and the one being spoken */
  ontext(text: string): void;
  /** 0 (quiet) to 1 (speaking); only the app's recognizer says */
  onlevel(level: number): void;
  onend(end: VoiceEnd): void;
}

interface Listener {
  remove(): Promise<void>;
}

interface VoicePlugin {
  info(o: { language: string }): Promise<{
    available: boolean;
    onDevice: boolean;
    service: string | null;
  }>;
  checkPermissions(): Promise<{ microphone: PermissionState | 'prompt-with-rationale' }>;
  requestPermissions(): Promise<{ microphone: PermissionState | 'prompt-with-rationale' }>;
  start(o: { language: string; onDevice: boolean }): Promise<void>;
  stop(): Promise<void>;
  addListener(event: 'text', fn: (e: { text: string }) => void): Promise<Listener>;
  addListener(event: 'level', fn: (e: { level: number }) => void): Promise<Listener>;
  addListener(event: 'end', fn: (e: { reason: VoiceEnd }) => void): Promise<Listener>;
}

/** The browser's recognizer (Chrome, Safari, Edge; not Firefox, not Brave) */
interface WebRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type WebRecognitionClass = new () => WebRecognition;

/**
 * Where speech goes as last explained (and Continue tapped): asked once a device, and again when
 * it goes elsewhere (another language, which the device can't recognize itself).
 */
const EXPLAINED = 'ensydo:voice-explained';

const whereTo = (info: VoiceInfo | null) =>
  info ? [info.where, info.service].filter(Boolean).join(':') : '';

// Boxed: a plugin proxy answers any method, `then` too, so resolving a promise with it fails.
let native: Promise<{ plugin: VoicePlugin }> | undefined;
function plugin() {
  native ??= import('@capacitor/core').then(({ registerPlugin }) => ({
    plugin: registerPlugin<VoicePlugin>('Voice'),
  }));
  return native;
}

function webRecognition(): WebRecognitionClass | undefined {
  const g = globalThis as { SpeechRecognition?: WebRecognitionClass };
  return (
    g.SpeechRecognition ??
    (globalThis as { webkitSpeechRecognition?: WebRecognitionClass }).webkitSpeechRecognition
  );
}

/**
 * Whose recognizer the browser has: Chrome's (Google's servers), Edge's or Safari's (theirs). Other
 * Chromium browsers (Brave, plain Chromium) have the API but no service behind it: every go
 * fails, so they get no mic.
 */
function browserVoice(): VoiceWhere | null {
  const brands = (navigator as { userAgentData?: { brands?: { brand: string }[] } }).userAgentData
    ?.brands;
  if (!brands) return 'browser';
  if (brands.some((b) => b.brand === 'Google Chrome')) return 'google';
  if (brands.some((b) => b.brand === 'Microsoft Edge')) return 'browser';
  return null;
}

async function find(): Promise<VoiceInfo | null> {
  if (isNative) {
    try {
      const { plugin: p } = await plugin();
      const i = await p.info({ language: intlLocale() });
      if (!i.available) return null;
      if (i.onDevice) return { where: 'device' };
      return i.service ? { where: 'service', service: i.service } : { where: 'phone' };
    } catch {
      // An app from before the plugin (the web part updates on its own).
      return null;
    }
  }
  if (!webRecognition()) return null;
  const where = browserVoice();
  return where ? { where } : null;
}

let state = $state<{ info: VoiceInfo | null; ready: boolean }>({ info: null, ready: false });
let looked: Promise<void> | undefined;

/** Looks once whether this device can listen (and where); `voice.info` has the answer after. */
export function lookForVoice(): Promise<void> {
  looked ??= find().then(
    (info) => void (state = { info, ready: true }),
    () => void (state = { info: null, ready: true }),
  );
  return looked;
}

export const voice = {
  /** Null until looked or when the device can't */
  get info() {
    return state.info;
  },
  get explained() {
    const said = globalThis.localStorage?.getItem(EXPLAINED);
    // ('1': from before it said where. A browser has only one place.)
    return said === '1' ? !isNative : !!said && said === whereTo(state.info);
  },
  markExplained() {
    localStorage.setItem(EXPLAINED, whereTo(state.info));
  },
};

/**
 * Asks for the microphone where the app has to (the Android app: Android's own prompt). The
 * browser asks by itself when listening starts. False when it's refused.
 */
export async function allowMicrophone(): Promise<boolean> {
  if (!isNative) return true;
  try {
    const { plugin: p } = await plugin();
    if ((await p.checkPermissions()).microphone === 'granted') return true;
    return (await p.requestPermissions()).microphone === 'granted';
  } catch {
    return false;
  }
}

/** Starts listening; the returned function stops it (then `onend('stopped')` follows). */
export function listen(s: Session): () => void {
  if (isNative) return listenNative(s);
  return listenWeb(s);
}

function listenNative(s: Session): () => void {
  let stopped = false;
  const listeners: Promise<Listener>[] = [];
  const done = (end: VoiceEnd) => {
    for (const l of listeners) void l.then((x) => x.remove());
    s.onend(end);
  };
  void plugin().then(async ({ plugin: p }) => {
    listeners.push(
      p.addListener('text', (e) => s.ontext(e.text)),
      p.addListener('level', (e) => s.onlevel(e.level)),
      p.addListener('end', (e) => done(e.reason)),
    );
    await Promise.all(listeners);
    if (stopped) return done('stopped');
    // Where it was explained: the on-device recognizer only when that's what was said.
    await p
      .start({ language: intlLocale(), onDevice: state.info?.where === 'device' })
      .catch(() => done('failed'));
  });
  return () => {
    stopped = true;
    void plugin().then(({ plugin: p }) => p.stop());
  };
}

function listenWeb(s: Session): () => void {
  const Recognition = webRecognition();
  if (!Recognition) {
    queueMicrotask(() => s.onend('failed'));
    return () => {};
  }
  const r = new Recognition();
  r.lang = intlLocale();
  r.continuous = true;
  r.interimResults = true;
  let end: VoiceEnd = 'silence';
  r.onresult = (e) => {
    let text = '';
    for (let i = 0; i < e.results.length; i++) text += e.results[i]?.[0]?.transcript ?? '';
    s.ontext(text.trim());
  };
  r.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') end = 'denied';
    else if (e.error === 'language-not-supported') end = 'language';
    else if (e.error !== 'no-speech' && e.error !== 'aborted') end = 'failed';
  };
  r.onend = () => s.onend(end);
  r.start();
  return () => {
    if (end === 'silence') end = 'stopped';
    r.stop();
  };
}
