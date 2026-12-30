import { mount, type Island } from '../island';
import { toPage, type ToApp } from './bridge';
import './page.css';

/**
 * The native Android app's drawing page (Dm6amjU1): the web's editor (../island.ts) for a WebView
 * that loads nothing but these files (DrawingPage.kt). It takes the first port the app hands it
 * and talks over that alone (./bridge.ts).
 */

/** How long the hand rests before the app gets the scene to keep */
const DRAFT_MS = 1500;

/** How long it waits at most while the hand never rests */
const DRAFT_MAX_MS = 4000;

const el = document.getElementById('drawing')!;

function start(port: MessagePort) {
  const say = (m: ToApp) => port.postMessage(JSON.stringify(m));
  let island: Island | null = null;
  let told = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** By when what's drawn goes over (`performance.now()`); 0: it's there. */
  let due = 0;
  /** The last scene the app was given: the same one isn't sent twice. */
  let sent: string | null = null;

  /** Gives the app the scene when it changed and it doesn't have it yet. */
  function draft() {
    clearTimeout(timer);
    due = 0;
    if (!island?.changed()) return;
    const { json } = island.scene();
    if (json === sent) return;
    sent = json;
    say({ t: 'draft', json });
  }

  port.onmessage = (e: MessageEvent) => {
    const m = toPage(e.data);
    if (!m) return;
    if (m.t === 'ask') {
      clearTimeout(timer);
      due = 0;
      // Changed and undone: the app has the change ([draft]), so it gets what's there now too.
      const json = island && (sent !== null || island.changed()) ? island.scene().json : null;
      return say({ t: 'scene', id: m.id, json });
    }
    if (m.t === 'theme') return island?.setTheme(m.theme);
    if (island) return;
    try {
      island = mount(el, {
        json: m.json ?? undefined,
        theme: m.theme,
        readOnly: m.readOnly,
        lang: m.lang === 'de' ? 'de-DE' : undefined,
        embedded: true,
        // Not before: the app's own spinner stays until there's something to draw on.
        onready: () => say({ t: 'opened' }),
        onchange: () => {
          // Excalidraw says so for a moved pointer too.
          if (m.readOnly || !island?.changed()) return;
          if (!told) {
            told = true;
            say({ t: 'changed' });
          }
          clearTimeout(timer);
          const at = performance.now();
          due ||= at + DRAFT_MAX_MS;
          timer = setTimeout(draft, Math.min(DRAFT_MS, due - at));
        },
      });
    } catch {
      // Not a drawing. Nothing of the error is said: it could quote the file.
      say({ t: 'failed' });
    }
  };

  // The app goes to the background, where it may be ended: what's drawn goes over at once.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') draft();
  });

  addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || !island) return;
      const did = island.escape();
      if (did === 'excalidraw') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (did === 'close') say({ t: 'close' });
    },
    true,
  );

  say({ t: 'ready' });
}

const take = (e: MessageEvent) => {
  const port = e.ports[0];
  if (!port) return;
  removeEventListener('message', take);
  start(port);
};
addEventListener('message', take);
