/**
 * `LOOK_CHECK=1 pnpm screenshots`: a run made to be compared with another one, element by element
 * and pixel by pixel (dev/look-diff.ts), to show that a change to the code changes nothing on the
 * screen. The account has the same name in every run, phones have a notch and a home indicator (the
 * insets are 0 in a browser, so a wrong safe-area padding would look right), and beside each
 * picture lies what every element of the page looks like: a picture shows one screenful, this
 * also what's scrolled away.
 */
import { gzipSync } from 'node:zlib';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { serverDb } from '../e2e/helpers';
import type { Look } from '../dev/look-diff';

export const LOOK = !!process.env.LOOK_CHECK;

/**
 * `LOOK_CHECK=desktop` or `=phone` takes only that layout's pictures: two runs at once are done
 * sooner than one. (The phone's still walks through the desktop: that fills in the account.)
 */
export const LOOK_ONLY = ['desktop', 'phone'].find((l) => l === process.env.LOOK_CHECK);

/** A phone's status bar and home indicator (CSS px) */
export const INSETS = { top: 47, bottom: 34 };

/**
 * The same account in every run: colours come from chance (a new list's) and from the user's id
 * (their picture's). Needs a fresh database, as each run of the e2e server makes one.
 */
export function sameUserIds() {
  serverDb('create sequence look_user');
  serverDb(
    "alter table users alter column id set default ('00000000-0000-4000-8000-' || lpad(nextval('look_user')::text, 12, '0'))::uuid",
  );
}

let contexts = 0;
/**
 * Chance that falls the same way in every run, and another way in each browser and after each
 * load. `crypto`'s too, which ids and the recovery key come from: counted per length, so that a
 * sync's nonce in between doesn't change the next key. Ids (16 bytes) also rise, so tasks that tie
 * and go by their ids are in the order they were made.
 */
export const sameChance = (ctx: BrowserContext) =>
  ctx.addInitScript((context) => {
    let load = 0;
    try {
      load = Number(sessionStorage.getItem('look-load') ?? 0) + 1;
      sessionStorage.setItem('look-load', String(load));
    } catch {
      // (No storage on a page without an address, nothing of ours runs there)
    }
    let n = 0;
    Math.random = () => 0.4 + ++n * 1e-9;
    const calls = new Map<number, number>();
    crypto.getRandomValues = <T extends ArrayBufferView | null>(into: T): T => {
      if (!into) return into;
      const bytes = new Uint8Array(into.buffer, into.byteOffset, into.byteLength);
      const call = (calls.get(bytes.length) ?? 0) + 1;
      calls.set(bytes.length, call);
      let state = (context * 7_368_787 + load * 104_729 + bytes.length * 1_299_709 + call) >>> 0;
      for (let i = 0; i < bytes.length; i++) {
        // mulberry32
        state = (state + 0x6d2b79f5) >>> 0;
        let t = Math.imul(state ^ (state >>> 15), state | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        bytes[i] = (t ^ (t >>> 14)) >>> 24;
      }
      if (bytes.length === 16)
        bytes.set([load >>> 8, load, call >>> 24, call >>> 16, call >>> 8, call]);
      return into;
    };
  }, ++contexts);

/**
 * The page at rest: synced (a long sync puts a badge on the picture), and nothing in it has
 * changed for a moment (what the app mounts when the browser is idle is there), its fades at their
 * end and its "1 minute ago"s all "just now".
 */
export async function atRest(page: Page) {
  await expect(page.locator('[data-testid=sync-status][data-state=syncing]')).toHaveCount(0);
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        const end = setTimeout(finish, 5000);
        // (Then once more when the browser is idle: the app keeps work for such a moment.)
        const idle = () => requestIdleCallback(() => (quiet = setTimeout(finish, 100)));
        let quiet = setTimeout(idle, 300);
        const watch = new MutationObserver(() => {
          clearTimeout(quiet);
          quiet = setTimeout(idle, 300);
        });
        // (Not <html>: the phone's pointer is kept on touch there, again and again.)
        watch.observe(document.body, { subtree: true, childList: true, attributes: true });
        function finish() {
          clearTimeout(end);
          clearTimeout(quiet);
          watch.disconnect();
          done();
        }
      }),
  );
  await page.evaluate(() => {
    // A closed sheet's fades stand still halfway while nothing draws it: to their end.
    for (const a of document.getAnimations()) if (a instanceof CSSTransition) a.finish();
    // Two sheets closing into each other leave the page's overscroll as either had it.
    document.documentElement.style.removeProperty('overscroll-behavior-y');
    // How long ago a comment was written depends on how fast the run is.
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const text = texts.currentNode as Text;
      if (/^\s*\d+ minutes? ago\s*$/.test(text.data)) text.data = 'just now';
    }
  });
}

/**
 * Every element, its ::before and ::after and every run of text: its tag, its box and all its
 * computed styles (what isn't shown has neither, and nothing inside it is listed). No class names:
 * they may change, what they come to may not. Gzipped JSON (`Look`, dev/look-diff.ts): each
 * distinct style once, its values as numbers into `values`. (Read in the page: Chrome's own
 * DOMSnapshot now and then hangs or takes the page down with it.)
 */
export async function lookOf(page: Page): Promise<Buffer> {
  const look = await page.evaluate((): Look => {
    // (Custom properties aren't listed; what they do shows in the properties that use them.)
    // (Nor the name a scroller gives its scrollbar, which a closed card keeps.)
    const names = [...getComputedStyle(document.body)].filter(
      (name) => !name.startsWith('--') && !name.startsWith('scroll-timeline'),
    );
    const values = new Map<string, number>();
    const styles = new Map<string, number>();
    const elements: Look['elements'] = [];
    const number = (of: Map<string, number>, key: string) => {
      if (!of.has(key)) of.set(key, of.size);
      return of.get(key)!;
    };
    const boxOf = ({ x, y, width, height }: DOMRect) =>
      [x, y, width, height].map((n) => Math.round(n * 100) / 100).join(' ');
    // The number in a generated id, `mask-image: url("#c301-ink")`, counts what was shown before.
    const styleOf = (style: CSSStyleDeclaration) =>
      number(
        styles,
        names
          .map((name) =>
            number(values, style.getPropertyValue(name).replace(/url\("#c\d+/g, 'url("#c')),
          )
          .join(' '),
      );
    const range = document.createRange();
    const walk = (el: Element) => {
      const tag = el.localName;
      if (/^(script|style|link|meta|title|head)$/.test(tag)) return;
      // (SvelteKit's, for screen readers: the page's title, there at a moment of its own)
      if (el.id === 'svelte-announcer') return;
      // (Put at the page's end at a moment of their own, nothing of them on screen: drag and
      // drop's texts for screen readers, and the hidden box where the card measures text.)
      if (el.id.startsWith('dnd-kit-') || el.matches('[data-text-measure]')) return;
      const style = getComputedStyle(el);
      // (A closed card's faded-out scrollbar stays as it was when the card was last open.)
      const leftover = style.opacity === '0' && el.matches('[data-testid=sheet-scroll-indicator]');
      if (leftover || style.display === 'none') {
        elements.push([tag, '', -1]);
        return;
      }
      elements.push([tag, boxOf(el.getBoundingClientRect()), styleOf(style)]);
      const pseudo = (which: string) => {
        const own = getComputedStyle(el, which);
        if (own.content !== 'none' && own.content !== 'normal' && own.display !== 'none')
          elements.push([which, `${own.width} ${own.height}`, styleOf(own)]);
      };
      pseudo('::before');
      for (const child of el.childNodes) {
        if (child instanceof Element) walk(child);
        else if (child instanceof Text) {
          range.selectNodeContents(child);
          const box = range.getBoundingClientRect();
          // (No box: the white space between elements)
          if (box.width || box.height) elements.push(['#text', boxOf(box), -1]);
        }
      }
      pseudo('::after');
    };
    walk(document.documentElement);
    return { names, values: [...values.keys()], styles: [...styles.keys()], elements };
  });
  return gzipSync(JSON.stringify(look), { level: 1 });
}
