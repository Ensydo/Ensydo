/**
 * What the Android app and its drawing page say to each other over their one message port, as JSON
 * text (the app's end: DrawingSession.kt). The app reads and writes the file; the page only ever
 * has the scene. No keys, no tokens, no names cross it.
 */

/** From the app */
export type ToPage =
  | {
      t: 'open';
      /** The `.excalidraw` file; null for a new drawing */
      json: string | null;
      theme: 'light' | 'dark';
      lang: 'en' | 'de';
      readOnly: boolean;
    }
  | { t: 'theme'; theme: 'light' | 'dark' }
  /** Asks for the scene as it is now ([ToApp] `scene` with the same `id`) */
  | { t: 'ask'; id: number };

/** To the app */
export type ToApp =
  /** The page runs and waits for `open` */
  | { t: 'ready' }
  /** The drawing is on screen */
  | { t: 'opened' }
  /** The file isn't a drawing, or the editor couldn't start */
  | { t: 'failed' }
  /** Something changed since it opened (once) */
  | { t: 'changed' }
  /** The scene after a change (once the hand rests), for the app to keep in case it's ended */
  | { t: 'draft'; json: string }
  /** The answer to `ask`; `json` null when nothing changed since it opened */
  | { t: 'scene'; id: number; json: string | null }
  /** Escape with nothing selected */
  | { t: 'close' };

const theme = (v: unknown) => (v === 'dark' ? 'dark' : 'light');

/** A message from the app, checked; null for anything else. */
export function toPage(data: unknown): ToPage | null {
  if (typeof data !== 'string') return null;
  let m: Record<string, unknown> | null;
  try {
    m = JSON.parse(data) as Record<string, unknown> | null;
  } catch {
    return null;
  }
  if (!m || typeof m !== 'object') return null;
  switch (m.t) {
    case 'open':
      if (typeof m.json !== 'string' && m.json !== null) return null;
      return {
        t: 'open',
        json: m.json,
        theme: theme(m.theme),
        lang: m.lang === 'de' ? 'de' : 'en',
        // Anything but a plain "no" only shows it.
        readOnly: m.readOnly !== false,
      };
    case 'theme':
      return { t: 'theme', theme: theme(m.theme) };
    case 'ask':
      return typeof m.id === 'number' ? { t: 'ask', id: m.id } : null;
    default:
      return null;
  }
}
