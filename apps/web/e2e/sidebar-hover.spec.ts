import { expect, type Locator, type Page } from '@playwright/test';
import { decodeWire, encodeWire } from '@ensydo/kernel/wire';
import { test, setUp } from './helpers';

/**
 * Desktop: hovering a list in the sidebar shows its ⋯ (the Inbox has none) over the row's end. The
 * name stays readable: only what runs under the ⋯ fades out, never the end of a short name, and
 * the shared icon makes room for the ⋯ instead of lying under it (UH7ZOPQx: "Garden" showed as
 * "Gar" with the ⋯ over its shared icon). Light and dark, a shared list with a short and a long
 * name, at rest, hovered and with the ⋯ menu open; the screenshots are attached.
 */
test.use({ viewport: { width: 1440, height: 900 } });

const SHORT = 'Garden';
const LONG = 'Plans for the long weekend away in the mountains';
const PLAIN = 'Errands';
const PLAIN_LONG = 'Everything for the move to the new flat in spring';

/** Where the name ends and what lies over the row's end, in px */
const measure = (row: Locator) =>
  row.evaluate((li) => {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const name = li.querySelector<HTMLElement>('[data-testid=list-name]')!;
    const box = name.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(name);
    const text = range.getBoundingClientRect();
    const style = getComputedStyle(name);
    const masked = style.maskImage !== 'none' && style.maskImage !== '';
    const cut = masked ? parseFloat(style.getPropertyValue('--cut')) * rem : 0;
    const actions = [...li.querySelectorAll<HTMLElement>('[data-sidebar=menu-action]')]
      .filter((el) => getComputedStyle(el).opacity === '1')
      .map((el) => el.getBoundingClientRect().toJSON() as DOMRect);
    const icon = li.querySelector<HTMLElement>('[aria-label=Shared]');
    return {
      truncated: name.scrollWidth > name.clientWidth,
      textLeft: text.left,
      textEnd: Math.min(text.right, box.right),
      top: text.top,
      height: text.height,
      /** Fully opaque up to here (the mask's fade is 0.75rem) */
      clearEnd: masked ? box.right - cut - 0.75 * rem : box.right,
      /** Nothing of the name shows past here */
      visibleEnd: masked ? box.right - cut : box.right,
      actions,
      icon: icon && {
        box: icon.getBoundingClientRect().toJSON() as DOMRect,
        shown: getComputedStyle(icon).visibility !== 'hidden',
      },
    };
  });

/** The spread of brightness in a strip of the screen: text drawn there has some, a plain fill none. */
async function ink(page: Page, clip: { x: number; y: number; width: number; height: number }) {
  const shot = await page.screenshot({ clip });
  return page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const g = new OffscreenCanvas(img.width, img.height).getContext('2d')!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, img.width, img.height).data;
    let [lo, hi] = [255, 0];
    for (let i = 0; i < d.length; i += 4) {
      const l = (d[i]! + d[i + 1]! + d[i + 2]!) / 3;
      lo = Math.min(lo, l);
      hi = Math.max(hi, l);
    }
    return hi - lo;
  }, shot.toString('base64'));
}

const overlaps = (a: DOMRect, b: DOMRect) =>
  a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom && b.top < a.bottom;

test(
  'sidebar: hovering a list keeps its name readable and its shared icon out from under the ⋯, light and dark (UH7ZOPQx)',
  { tag: '@visual' },
  async ({ page: a }, testInfo) => {
    // Two lists count as shared: their member count in what the server sends (a second user and an
    // invitation would only make the test slower; what's drawn is the same).
    const shared = new Set<string>();
    await a.route('**/api/sync/pull', async (route) => {
      const res = await route.fetch();
      const body = decodeWire(await res.body()) as { spaces?: { id: string; members: number }[] };
      for (const s of body.spaces ?? []) if (shared.has(s.id)) s.members = 2;
      await route.fulfill({ response: res, body: Buffer.from(encodeWire(body)) });
    });
    await setUp(a, `e2e-sidebar-hover-${Date.now()}`, async (s) => {
      shared.add((await s.list(SHORT)).id);
      shared.add((await s.list(LONG)).id);
      await s.list(PLAIN);
      await s.list(PLAIN_LONG);
    });
    const column = a.locator('[data-slot=sidebar-inner]');
    const row = (name: string) => a.locator('[data-testid=list]', { hasText: name });
    await expect(row(SHORT).getByLabel('Shared', { exact: true })).toBeVisible();
    await expect(row(LONG).getByLabel('Shared', { exact: true })).toBeVisible();
    await expect(row(PLAIN).getByLabel('Shared', { exact: true })).toHaveCount(0);
    const shoot = async (label: string) => {
      const box = (await column.boundingBox())!;
      await testInfo.attach(label, {
        body: await a.screenshot({ clip: { ...box, height: Math.min(box.height, 420) } }),
        contentType: 'image/png',
      });
    };

    const check = async (name: string, state: string) => {
      const m = await measure(row(name));
      const what = `${name} (${state})`;
      expect(m.actions.length, `${what}: its ⋯ shows`).toBeGreaterThan(0);
      // A name that fits is whole: no part of it under the fade.
      if (!m.truncated)
        expect(m.textEnd, `${what}: the name's end is clear`).toBeLessThanOrEqual(m.clearEnd + 0.5);
      // Nothing of the name under the ⋯ (or the Inbox's +).
      const firstAction = Math.min(...m.actions.map((r) => r.left));
      expect(
        Math.min(m.textEnd, m.visibleEnd),
        `${what}: the name ends before the ⋯`,
      ).toBeLessThanOrEqual(firstAction + 0.5);
      // The shared icon isn't under the ⋯: it shows beside it or makes room.
      if (m.icon?.shown)
        for (const r of m.actions)
          expect(overlaps(m.icon.box, r), `${what}: shared icon under the ⋯`).toBe(false);
      // As drawn: a short name's last letters have as much ink as its first.
      if (!m.truncated) {
        const strip = { y: m.top, width: 5, height: m.height };
        const start = await ink(a, { ...strip, x: m.textLeft });
        const end = await ink(a, { ...strip, x: m.textEnd - 5 });
        expect(end, `${what}: the name's last letters show`).toBeGreaterThan(start * 0.5);
      }
    };

    for (const scheme of ['light', 'dark'] as const) {
      await a.emulateMedia({ colorScheme: scheme });
      await expect
        .poll(() => a.evaluate(() => document.documentElement.classList.contains('dark')))
        .toBe(scheme === 'dark');
      await a.mouse.move(900, 600);
      await shoot(`${scheme}-rest`);
      for (const name of [SHORT, LONG, PLAIN, PLAIN_LONG]) {
        await row(name).getByTestId('list-name').hover();
        await expect
          .poll(() =>
            row(name)
              .getByRole('button', { name: 'List menu' })
              .evaluate((el) => getComputedStyle(el).opacity),
          )
          .toBe('1');
        await check(name, `${scheme}, hovered`);
        await shoot(`${scheme}-hover-${name.split(' ')[0]}`);
      }
      // The ⋯ menu open holds the row as hovered.
      await row(SHORT).getByRole('button', { name: 'List menu' }).click();
      await expect(a.getByRole('menu')).toBeVisible();
      await a.mouse.move(900, 600);
      await check(SHORT, `${scheme}, menu open`);
      await shoot(`${scheme}-menu-${SHORT}`);
      await a.keyboard.press('Escape');
      await expect(a.getByRole('menu')).toHaveCount(0);
      await a.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    }
  },
);
