import { intlLocale } from './i18n';

/**
 * Speaking a new task's title: the browser's speech recognizer (Web Speech). Ensydo only
 * ever gets the text, never the recording.
 *
 * Where the speech is turned into text, as far as the app can tell, for the explanation shown
 * before the first use: `google` Chrome (Google's servers); `browser` another browser's.
 */
export type VoiceWhere = 'google' | 'browser';

export interface VoiceInfo {
  where: VoiceWhere;
}

/** Why listening ended: stopped (a tap, the card closing), the speaker went quiet, or not at all. */
export type VoiceEnd = 'stopped' | 'silence' | 'denied' | 'language' | 'failed';

interface Session {
  /** What's been heard so far in this go, finished parts and the one being spoken */
  ontext(text: string): void;
  onend(end: VoiceEnd): void;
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
 * it goes elsewhere.
 */
const EXPLAINED = 'ensydo:voice-explained';

const whereTo = (info: VoiceInfo | null) => info?.where ?? '';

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

function find(): VoiceInfo | null {
  if (!webRecognition()) return null;
  const where = browserVoice();
  return where ? { where } : null;
}

let state = $state<{ info: VoiceInfo | null; ready: boolean }>({ info: null, ready: false });
let looked = false;

/** Looks once whether this device can listen (and where); `voice.info` has the answer after. */
export function lookForVoice() {
  if (looked) return;
  looked = true;
  state = { info: find(), ready: true };
}

export const voice = {
  /** Null until looked or when the device can't */
  get info() {
    return state.info;
  },
  get explained() {
    const said = globalThis.localStorage?.getItem(EXPLAINED);
    // ('1': from before it said where. A browser has only one place.)
    return said === '1' || (!!said && said === whereTo(state.info));
  },
  markExplained() {
    localStorage.setItem(EXPLAINED, whereTo(state.info));
  },
};

/** Starts listening; the returned function stops it (then `onend('stopped')` follows). */
export function listen(s: Session): () => void {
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
