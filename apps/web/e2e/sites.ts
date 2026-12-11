/**
 * E2E_COVERAGE only (iycdHf3G): which of the app's elements each spec acted on or looked at, by the
 * sites the coverage build tags them with (dev/sites.ts: `data-s="<site>"` on an element,
 * `data-sc-<site>` where a component tag's rest props reached the DOM). Per spec file:
 *
 * - `seen`: every site its pages ever rendered (a MutationObserver from an init script);
 * - `touched`: what its actions and assertions targeted, with their ancestors and descendants
 *   (a click on a row's button touches the row; a text assertion on a list touches its rows), the
 *   focused element for keyboard input, the stack under the pointer for page.mouse;
 * - `pixels`: what was on the page when it looked at pixels or styles (a screenshot, toHaveCSS,
 *   a CDP screenshot or screencast, `evaluate` code reading styles or pixels; for a locator's
 *   screenshot or style only that element's);
 * - `geometry`: what was on the page when it looked at layout (boundingBox, toBeInViewport,
 *   scrolling into view, page.mouse, a viewport resize, `evaluate` code reading boxes or
 *   scroll), and what lies around each target it clicked or tapped (another element moving over
 *   it is what a layout change breaks a click with).
 *
 * dev/coverage-map.ts places them on the elements of the sources; packages/release
 * src/affected.ts picks by them for markup-only changes. Recording never fails a test: each look
 * is time-boxed and its errors dropped.
 */
import type { BrowserContext, CDPSession, Locator, Page } from '@playwright/test';

export type SiteRecord = {
  seen: string[];
  touched: string[];
  pixels: string[];
  geometry: string[];
};
type Kind = 'seen' | 'touched' | 'pixels' | 'geometry';
type Sets = Record<Kind, Set<string>>;

/** evaluate code that reads styles or pixels (affected.ts's LOOKS, in the page). */
export const LOOKS_CODE =
  /getComputedStyle|computedStyleMap|getImageData|toDataURL|toBlob|createImageBitmap|readPixels|drawImage|getAnimations/;
/** evaluate code that reads layout. */
export const LAYOUT_CODE =
  /getBoundingClientRect|getClientRects|offset(Width|Height|Top|Left)|client(Width|Height|Top|Left)|scroll(Width|Height|Top|Left|By|To|IntoView)|elements? ?FromPoint|IntersectionObserver|ResizeObserver|checkVisibility|inner(Width|Height)|visualViewport|caretRangeFromPoint|caretPositionFromPoint/;

/** In the page: collects each new element's sites into `__e2eSites` (drained by `look`). */
const OBSERVE = `(() => {
  if (window.__e2eSites) return;
  const seen = (window.__e2eSites = new Set());
  const add = (el) => {
    const s = el.getAttribute && el.getAttribute('data-s');
    if (s) seen.add(s);
    if (el.attributes) for (const a of el.attributes) if (a.name.startsWith('data-sc-')) seen.add(a.name.slice(8));
  };
  const scan = (n) => {
    if (n.nodeType !== 1) return;
    add(n);
    for (const el of n.querySelectorAll('*')) add(el);
  };
  const start = () => {
    scan(document.documentElement);
    new MutationObserver((ms) => {
      for (const m of ms) {
        if (m.type === 'attributes') add(m.target);
        else for (const n of m.addedNodes) scan(n);
      }
    }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-s'] });
  };
  if (document.documentElement) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})()`;

/** Bits of what `look` collects (in the page). */
const UP = 1;
const DOWN = 2;
const AROUND = 4;
const ALL = 8;

/**
 * In the page: the sites of `els` (and, by `mode`, their ancestors, descendants, what lies around
 * them, or the whole document), plus the sites rendered since the last call. As a string: it runs
 * through evaluate and evaluateAll alike.
 */
const LOOK = `(els, [mode, points]) => {
  const out = new Set();
  const add = (el) => {
    if (!el || el.nodeType !== 1) return;
    const s = el.getAttribute('data-s');
    if (s) out.add(s);
    for (const a of el.attributes) if (a.name.startsWith('data-sc-')) out.add(a.name.slice(8));
  };
  const up = (el) => { for (let e = el; e; e = e.parentElement || (e.getRootNode && e.getRootNode().host)) add(e); };
  const stack = (x, y) => { for (const e of document.elementsFromPoint(x, y)) up(e); };
  els = (els || []).filter((e) => e && e.nodeType === 1);
  if (mode & ${ALL}) for (const e of document.querySelectorAll('*')) add(e);
  for (const el of els) {
    if (mode & ${UP}) up(el); else add(el);
    if (mode & ${DOWN}) { let n = 0; for (const e of el.querySelectorAll('*')) { if (++n > 5000) break; add(e); } }
    if (mode & ${AROUND}) {
      const r = el.getBoundingClientRect();
      const pad = 24;
      for (const fx of [0, 0.5, 1]) for (const fy of [0, 0.5, 1]) {
        const x = Math.min(innerWidth - 1, Math.max(0, r.left - pad + fx * (r.width + 2 * pad)));
        const y = Math.min(innerHeight - 1, Math.max(0, r.top - pad + fy * (r.height + 2 * pad)));
        stack(x, y);
      }
    }
  }
  for (const [x, y] of points || []) {
    stack(x, y);
    for (const [dx, dy] of [[-24, -24], [24, -24], [-24, 24], [24, 24]]) stack(Math.max(0, x + dx), Math.max(0, y + dy));
  }
  if (document.activeElement && (mode & 16)) up(document.activeElement);
  const fresh = window.__e2eSites ? [...window.__e2eSites] : [];
  if (window.__e2eSites) window.__e2eSites.clear();
  return [[...out], fresh];
}`;
const FOCUSED = 16;

const bySpec = new Map<string, Sets>();
const specOf = new WeakMap<BrowserContext, string>();
/** Pages a CDP screencast films: everything they show counts as looked at. */
const filmed = new WeakSet<Page>();
const pending = new Set<Promise<unknown>>();

function sets(spec: string): Sets {
  let s = bySpec.get(spec);
  if (!s)
    bySpec.set(
      spec,
      (s = { seen: new Set(), touched: new Set(), pixels: new Set(), geometry: new Set() }),
    );
  return s;
}

/** Waits at most `ms` for `p`; its error or a late answer is dropped. */
function boxed<T>(p: Promise<T>, ms = 500): Promise<T | undefined> {
  const q = Promise.race([p, new Promise<undefined>((r) => setTimeout(() => r(undefined), ms))]);
  const done = q.catch(() => undefined);
  // The look itself, which may answer after the box: writeSites waits for it, the test doesn't.
  const late = p.catch(() => undefined);
  pending.add(late);
  void late.finally(() => pending.delete(late));
  return done;
}

const originals = new Map<string, (...a: unknown[]) => unknown>();
/**
 * Why the recorder can't work (a Playwright internal it wraps is gone): then it writes no records
 * and the map has no elements, so dev/affected-specs keeps the rules without them (an empty
 * record would read as "no spec looked" and pick nothing).
 */
let broken: string | undefined;
/** The wrapped methods the records rest on (internal ones included: Frame._expect, …). */
const NEEDED = [
  'Locator.click',
  'Locator.fill',
  'Locator.boundingBox',
  'Frame._expect',
  'Page.screenshot',
  'Page._expectScreenshot',
  'Page.evaluate.wrapped',
  'Mouse.click',
  'Keyboard.press',
];
const original = (key: string) => originals.get(key)!;

/** Records what `target` (a locator, or the page) shows by `mode` into `kinds` of its spec. */
async function look(
  page: Page | undefined,
  target: Locator | undefined,
  mode: number,
  kinds: Kind[],
  points: [number, number][] = [],
): Promise<void> {
  if (!page || page.isClosed()) return;
  const spec = specOf.get(page.context());
  if (spec === undefined) return;
  if (filmed.has(page)) {
    mode |= ALL;
    kinds = [...kinds, 'pixels'];
  }
  const fn = `(${LOOK})`;
  const r = (await boxed(
    target
      ? (original('raw:Locator.evaluateAll').call(target, fn, [mode, points]) as Promise<unknown>)
      : (original('raw:Page.evaluate').call(
          page,
          `(${LOOK})([], ${JSON.stringify([mode, points])})`,
        ) as Promise<unknown>),
  )) as [string[], string[]] | undefined;
  if (!r) return;
  const s = sets(spec);
  for (const id of r[1]) s.seen.add(id);
  for (const k of kinds) for (const id of r[0]) s[k].add(id);
}

const pageOfLocator = (l: Locator): Page | undefined => {
  try {
    return l.page();
  } catch {
    return undefined;
  }
};

/** Locator methods: what each records, before and after it runs. */
const LOCATOR: Record<string, (args: unknown[]) => { mode: number; kinds: Kind[] }> = {};
for (const m of [
  'click',
  'dblclick',
  'tap',
  'check',
  'uncheck',
  'setChecked',
  'dragTo',
  'hover',
  'selectOption',
  'setInputFiles',
  'drop',
])
  LOCATOR[m] = () => ({ mode: UP | DOWN | AROUND, kinds: ['touched', 'geometry'] });
for (const m of [
  'fill',
  'clear',
  'press',
  'pressSequentially',
  'type',
  'focus',
  'blur',
  'selectText',
  'dispatchEvent',
  'textContent',
  'innerText',
  'innerHTML',
  'inputValue',
  'getAttribute',
  'isVisible',
  'isHidden',
  'isEnabled',
  'isDisabled',
  'isChecked',
  'isEditable',
  'count',
  'allTextContents',
  'allInnerTexts',
  'waitFor',
  'ariaSnapshot',
  'elementHandle',
  'elementHandles',
])
  LOCATOR[m] = () => ({ mode: UP | DOWN, kinds: ['touched'] });
LOCATOR.boundingBox = () => ({ mode: UP | DOWN | AROUND, kinds: ['touched', 'geometry'] });
LOCATOR.scrollIntoViewIfNeeded = () => ({ mode: UP | DOWN | ALL, kinds: ['touched', 'geometry'] });
LOCATOR.screenshot = () => ({ mode: UP | DOWN, kinds: ['touched', 'pixels'] });
const evaluating = (args: unknown[]) => {
  const code = String(args[0]);
  const kinds: Kind[] = ['touched'];
  if (LOOKS_CODE.test(code)) kinds.push('pixels');
  if (LAYOUT_CODE.test(code)) kinds.push('geometry');
  // Code that reads the document beside its element looks at the whole page.
  const all = kinds.length > 1 && /\bdocument\b|\bwindow\b|querySelector/.test(code) ? ALL : 0;
  return { mode: UP | DOWN | all, kinds };
};
LOCATOR.evaluate = evaluating;
LOCATOR.evaluateAll = evaluating;
LOCATOR.evaluateHandle = evaluating;

/** Frame._expect's expressions (the web-first assertions) that look at styles or layout. */
const EXPECT_LOOKS = /^to\.have\.css/;
const EXPECT_LAYOUT = /^to\.be\.in\.viewport/;

type Proto = Record<string, unknown>;

function wrap(
  proto: Proto,
  key: string,
  name: string,
  record: (self: unknown, args: unknown[]) => Promise<void>,
) {
  const fn = proto[name];
  if (typeof fn !== 'function' || originals.has(key)) return;
  originals.set(key, fn as (...a: unknown[]) => unknown);
  proto[name] = async function (this: unknown, ...args: unknown[]) {
    await record(this, args);
    try {
      return await (fn as (...a: unknown[]) => Promise<unknown>).apply(this, args);
    } finally {
      await record(this, args);
    }
  };
}

/** Wraps Playwright's client classes once per worker (their prototypes are shared). */
function install(page: Page): void {
  if (originals.size) return;
  const P = Object.getPrototypeOf(page) as Proto;
  const L = Object.getPrototypeOf(page.locator('html')) as Proto;
  const F = Object.getPrototypeOf(page.mainFrame()) as Proto;
  const M = Object.getPrototypeOf(page.mouse) as Proto;
  const K = Object.getPrototypeOf(page.keyboard) as Proto;
  const T = Object.getPrototypeOf(page.touchscreen) as Proto;
  // The originals look uses, unwrapped.
  originals.set('raw:Locator.evaluateAll', L.evaluateAll as (...a: unknown[]) => unknown);
  originals.set('raw:Page.evaluate', P.evaluate as (...a: unknown[]) => unknown);
  // What a page rendered before it navigates away, which the new document doesn't know.
  for (const name of ['goto', 'reload', 'goBack', 'goForward'])
    wrap(P, `Page.${name}`, name, async (self) => look(self as Page, undefined, 0, []));
  for (const [name, how] of Object.entries(LOCATOR))
    wrap(L, `Locator.${name}`, name, async (self, args) => {
      const l = self as Locator;
      const { mode, kinds } = how(args);
      await look(pageOfLocator(l), l, mode, kinds);
    });
  wrap(F, 'Frame._expect', '_expect', async (self, args) => {
    const frame = self as { page(): Page; locator(s: string): Locator };
    const [expression, options] = args as [string, { selector?: string } | undefined];
    if (!options?.selector) return;
    const kinds: Kind[] = ['touched'];
    let mode = UP | DOWN;
    if (EXPECT_LOOKS.test(expression)) kinds.push('pixels');
    if (EXPECT_LAYOUT.test(expression)) {
      kinds.push('geometry');
      mode |= ALL;
    }
    let page: Page | undefined;
    try {
      page = frame.page();
    } catch {
      return;
    }
    await look(page, frame.locator(options.selector), mode, kinds);
  });
  // Page screenshots and toHaveScreenshot (a locator's: only its element).
  wrap(P, 'Page.screenshot', 'screenshot', async (self) =>
    look(self as Page, undefined, ALL, ['pixels']),
  );
  wrap(P, 'Page._expectScreenshot', '_expectScreenshot', async (self, args) => {
    const l = (args[0] as { locator?: Locator } | undefined)?.locator;
    await look(self as Page, l, l ? UP | DOWN : ALL, ['pixels']);
  });
  for (const name of ['evaluate', 'evaluateHandle', 'waitForFunction'])
    wrap(P, `Page.${name}.wrapped`, name, async (self, args) => {
      const code = String(args[0]);
      const kinds: Kind[] = [];
      if (LOOKS_CODE.test(code)) kinds.push('pixels');
      if (LAYOUT_CODE.test(code)) kinds.push('geometry');
      if (kinds.length) await look(self as Page, undefined, ALL, kinds);
    });
  wrap(P, 'Page.setViewportSize', 'setViewportSize', async (self) =>
    look(self as Page, undefined, ALL, ['geometry']),
  );
  const pointer = (proto: Proto, cls: string, names: string[]) => {
    for (const name of names)
      wrap(proto, `${cls}.${name}`, name, async (self, args) => {
        const page = (self as { _page?: Page })._page;
        const [x, y] = args as [unknown, unknown];
        const points: [number, number][] =
          typeof x === 'number' && typeof y === 'number' ? [[x, y]] : [];
        await look(page, undefined, 0, ['touched', 'geometry'], points);
      });
  };
  pointer(M, 'Mouse', ['click', 'dblclick', 'move', 'down', 'up', 'wheel']);
  pointer(T, 'Touchscreen', ['tap']);
  for (const name of ['press', 'type', 'down', 'up', 'insertText'])
    wrap(K, `Keyboard.${name}`, name, async (self) =>
      look((self as { _page?: Page })._page, undefined, FOCUSED, ['touched']),
    );
  const missing = NEEDED.filter((k) => !originals.has(k));
  if (!(page.mouse as unknown as { _page?: Page })._page) missing.push('Mouse._page');
  if (!(page.keyboard as unknown as { _page?: Page })._page) missing.push('Keyboard._page');
  if (missing.length) {
    broken = `e2e/sites.ts can't record element sites: Playwright has no ${missing.join(', ')}`;
    console.error(`::error::${broken}; the coverage map gets no elements`);
  }
}

/** CDP screenshots and screencasts count as looking at pixels (motion-like specs use them). */
function watchCdp(ctx: BrowserContext): void {
  const newSession = ctx.newCDPSession.bind(ctx);
  ctx.newCDPSession = async (target) => {
    const session: CDPSession = await newSession(target);
    const page = 'mainFrame' in target ? (target as Page) : undefined;
    if (!page) return session;
    const send = session.send.bind(session) as (m: string, p?: unknown) => Promise<unknown>;
    (session as unknown as { send: typeof send }).send = async (method, params) => {
      if (method === 'Page.startScreencast') {
        filmed.add(page);
        await look(page, undefined, ALL, ['pixels']);
      } else if (method === 'Page.stopScreencast') {
        await look(page, undefined, ALL, ['pixels']);
        filmed.delete(page);
      } else if (method === 'Page.captureScreenshot') await look(page, undefined, ALL, ['pixels']);
      return send(method, params);
    };
    return session;
  };
}

/** Records `ctx`'s pages for `spec` (the spec of the test that opened it). */
export async function recordSites(ctx: BrowserContext, spec: string): Promise<void> {
  specOf.set(ctx, spec);
  await ctx.addInitScript({ content: OBSERVE });
  watchCdp(ctx);
  const first = (p: Page) => install(p);
  ctx.pages().forEach(first);
  ctx.on('page', first);
}

/** Before a page or its context closes: the sites it rendered since the last look. */
export async function drainSites(page: Page): Promise<void> {
  if (!originals.size) return;
  await look(page, undefined, 0, []);
}

/** What the worker recorded, per spec, once its looks are in. */
export async function siteRecords(): Promise<Record<string, SiteRecord> | null> {
  if (broken) return null;
  // Looks still running (each boxed at 500 ms; one on a stuck page may never end): 10 s at most.
  await Promise.race([Promise.all(pending), new Promise((r) => setTimeout(r, 10_000).unref())]);
  return Object.fromEntries(
    [...bySpec].map(([spec, s]) => [
      spec,
      {
        seen: [...s.seen].sort(),
        touched: [...s.touched].sort(),
        pixels: [...s.pixels].sort(),
        geometry: [...s.geometry].sort(),
      },
    ]),
  );
}
