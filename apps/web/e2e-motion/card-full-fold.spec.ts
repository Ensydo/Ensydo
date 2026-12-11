/**
 * The user's recording (https://app.ensydo.com/t/hBvJP1vi), on a phone, in pixels (a CDP screencast:
 * what the compositor drew, not what the DOM says):
 *
 * - A long task's card scrolled until its title folds into the line at its top: the line comes
 *   in inside the card, nothing of it over the rows above (it slid in from above the card's top,
 *   fading in over the rows).
 * - Pulled down from full screen, the card shrinks back: its surface never reaches above where it
 *   rests (moved by a translate and cut by a clip, Chrome drew the clip a frame late: a band of
 *   the card's colour over the rows above for a frame or two).
 */
import { expect, test, type CDPSession, type Page } from './fixtures';
import { mkdirSync, writeFileSync } from 'node:fs';
import { openStage, PHONE } from './stage';

test.use(PHONE);

/** Where to write the frames to look at (none by default) */
const OUT = process.env.FOLD_FRAMES;

type Shot = { t: number; data: string };

async function record(page: Page, cdp: CDPSession, act: () => Promise<unknown>) {
  const frames: Shot[] = [];
  const onFrame = (f: { data: string; sessionId: number; metadata: { timestamp?: number } }) => {
    frames.push({ t: (f.metadata.timestamp ?? 0) * 1000, data: f.data });
    void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  };
  cdp.on('Page.screencastFrame', onFrame);
  await cdp.send('Page.startScreencast', {
    format: 'png',
    everyNthFrame: 1,
    maxWidth: PHONE.viewport.width,
    maxHeight: PHONE.viewport.height,
  });
  await act();
  await page.waitForTimeout(800);
  await cdp.send('Page.stopScreencast');
  cdp.off('Page.screencastFrame', onFrame);
  const out = frames.toSorted((a, b) => a.t - b.t);
  if (OUT) {
    const dir = `${OUT}/${test.info().title.slice(0, 20).replace(/\W+/g, '-')}`;
    mkdirSync(dir, { recursive: true });
    out.forEach((f, i) =>
      writeFileSync(`${dir}/${String(i).padStart(3, '0')}.png`, Buffer.from(f.data, 'base64')),
    );
  }
  return out;
}

/**
 * Each frame's grey levels (0–255, the mean of r, g, b) in a box of the screen, read in a page of
 * its own (a canvas): rows of `w` values
 */
async function greys(
  decoder: Page,
  frames: Shot[],
  box: { x: number; y: number; w: number; h: number },
) {
  const out: number[][][] = [];
  for (const f of frames)
    out.push(
      await decoder.evaluate(
        async ({ data, box }) => {
          const img = new Image();
          img.src = `data:image/png;base64,${data}`;
          await img.decode();
          const c = document.createElement('canvas');
          c.width = img.width;
          c.height = img.height;
          const ctx = c.getContext('2d')!;
          ctx.drawImage(img, 0, 0);
          const px = ctx.getImageData(box.x, box.y, box.w, box.h).data;
          const rows: number[][] = [];
          for (let y = 0; y < box.h; y++) {
            const row: number[] = [];
            for (let x = 0; x < box.w; x++) {
              const i = (y * box.w + x) * 4;
              row.push(Math.round((px[i]! + px[i + 1]! + px[i + 2]!) / 3));
            }
            rows.push(row);
          }
          return rows;
        },
        { data: f.data, box },
      ),
    );
  return out;
}

const card = (page: Page) => page.locator('[data-float-card]:not([data-closing])');

/** A card's text scrolled by a finger in the card: only with the lab's "Up anywhere enlarges"
 * off (else the card goes full screen first; a card's text is scrolled then once it's back) */
const upScrolls = (page: Page, on: boolean) =>
  page.evaluate((on) => {
    document.documentElement.dataset.floatTune = JSON.stringify(on ? { upEnlarges: false } : {});
  }, on);

test('the title’s folded line comes in inside the card, never over the rows above', async ({
  page,
  browser,
}) => {
  // Slowed down 5× (its fade with it): at 1× on a fast desktop the line is past the card's edge
  // within a frame or two; on the user's phone it was drawn over the row above for several.
  const stage = await openStage(page, 'phone-full-fold', { theme: 'dark', speed: 0.2 });
  const cdp = await stage.cdp();
  await stage.act('open');
  await stage.settled();
  await expect(card(page)).toHaveAttribute('data-state', 'card');
  const top = await card(page).evaluate((el) => Math.round(el.getBoundingClientRect().top));
  // Its text scrolled by a finger, slowly, until the title has folded into the line.
  const body = (await card(page).locator('[data-inline-body]').boundingBox())!;
  const x = Math.round(body.x + 60);
  const y0 = Math.round(Math.min(body.y + body.height - 40, top + 300));
  const f = await stage.finger();
  const line = card(page).getByTestId('card-folded-title');
  await upScrolls(page, true);
  const up = await record(page, cdp, async () => {
    await f.down(x, y0);
    for (let d = 3; d <= 150; d += 3) await f.move(x, y0 - d);
    await f.up();
  });
  await stage.settled();
  await upScrolls(page, false);
  await expect(card(page)).toHaveAttribute('data-state', 'card');
  await expect(line).toHaveCSS('opacity', '1');
  // And back down to the title: the line goes again (it slid up out of the card as it faded).
  const down = await record(page, cdp, async () => {
    await f.down(x, y0 - 150);
    for (let d = 3; d <= 150; d += 3) await f.move(x, y0 - 150 + d);
    await f.up();
  });
  await stage.settled();
  await page.waitForTimeout(1000);
  await expect(line).toHaveCSS('opacity', '0');
  const frames = [...up, ...down];

  // The rows right above the card stay as they were on every frame.
  const decoder = await browser.newPage();
  const band = { x: 0, y: Math.max(0, top - 24), w: PHONE.viewport.width, h: 24 };
  const seen = await greys(decoder, frames, band);
  const first = seen[0]!;
  const changed = seen.map((rows, i) => {
    let most = 0;
    rows.forEach((row, y) =>
      row.forEach((v, x) => (most = Math.max(most, Math.abs(v - first[y]![x]!)))),
    );
    return { frame: i, most };
  });
  expect(changed.filter((c) => c.most > 24)).toEqual([]);
  await decoder.close();
});

test('pulled down from full screen, the card shrinks without its surface above where it rests', async ({
  page,
  browser,
}) => {
  const stage = await openStage(page, 'phone-full-fold', { theme: 'dark' });
  const cdp = await stage.cdp();
  await stage.act('open');
  await stage.settled();
  const rest = await card(page).evaluate((el) => Math.round(el.getBoundingClientRect().top));
  await stage.act('swipe-close-up');
  await stage.settled();
  await expect(card(page)).toHaveAttribute('data-state', 'full');
  const frames = await record(page, cdp, async () => {
    await stage.act('swipe-close');
    await stage.settled();
  });
  await expect(card(page)).toHaveAttribute('data-state', 'card');

  // Down a column near its right edge (its padding: no text there): the card's colour at rest, then on every
  // frame where its surface starts. Once pulled below where it rests it never comes back above it.
  const decoder = await browser.newPage();
  const x = PHONE.viewport.width - 14;
  const columns = (await greys(decoder, frames, { x, y: 0, w: 1, h: PHONE.viewport.height })).map(
    (rows) => rows.map((r) => r[0]!),
  );
  const at = columns.at(-1)!;
  const surface = at[rest + 30]!;
  /** The first of 8 rows in a row in the card's colour, from the top of the page (below its header) */
  const startOf = (col: number[]) => {
    for (let y = 40; y < col.length - 8; y++)
      if (col.slice(y, y + 8).every((v) => Math.abs(v - surface) <= 2)) return y;
    return col.length;
  };
  const starts = columns.map(startOf);
  const pulled = starts.findIndex((s) => s > rest + 20);
  expect(pulled, `pulled below ${rest}: ${starts.join(' ')}`).toBeGreaterThanOrEqual(0);
  const above = starts.slice(pulled).filter((s) => s < rest - 3);
  expect(above, `surface starts: ${starts.slice(pulled).join(' ')} (rests at ${rest})`).toEqual([]);
  await decoder.close();
});

test('a fling past its ends doesn’t stretch what the card holds (Android)', async ({ page }) => {
  // The user's second recording (hBvJP1vi, 13:14Z): flung up to the title, Android's overscroll
  // stretch pulled the comment field stuck to the scroller's bottom down over the bottom row and
  // out of its fade for ~150 ms. Chromium draws no stretch here, so this checks what turns it
  // off: the scroller allows none (a pull past its ends moves the card instead).
  const stage = await openStage(page, 'phone-full-fold', { theme: 'dark' });
  await stage.act('open');
  await stage.settled();
  // (The comment field sticks to its bottom only while a reply is written now, pick B; the
  // stretch moved whatever sticks there.)
  await expect(card(page).getByTestId('inline-scroll')).toHaveCSS('overscroll-behavior-y', 'none');
});

test('grown from its text’s end, the folded line covers the text under it', async ({
  page,
  browser,
}) => {
  // The user's third recording (hBvJP1vi, 15:35Z): scrolled to the end of a long task, a swipe
  // on up grows the card to full screen over its text; the folded line had no background (the
  // text under it was faded out at the scroller's top only), so the text moving under it showed
  // through. Held mid-way (nothing animates), the line looks as it does at rest.
  const stage = await openStage(page, 'phone-full-fold', { theme: 'dark' });
  await stage.act('open');
  await stage.settled();
  const scroller = card(page).getByTestId('inline-scroll');
  const body = (await card(page).locator('[data-inline-body]').boundingBox())!;
  const top = await card(page).evaluate((el) => Math.round(el.getBoundingClientRect().top));
  const x = Math.round(body.x + 60);
  const y0 = Math.round(Math.min(body.y + body.height - 40, top + 380));
  const f = await stage.finger();
  // To the end of its text.
  await upScrolls(page, true);
  for (let k = 0; k < 4; k++) {
    await f.down(x, y0);
    for (let d = 6; d <= 300; d += 6) await f.move(x, y0 - d);
    await f.up();
    await stage.settled();
  }
  await upScrolls(page, false);
  await expect
    .poll(() => scroller.evaluate((s) => s.scrollHeight - s.clientHeight - s.scrollTop))
    .toBeLessThan(2);
  const line = card(page).getByTestId('card-folded-title');
  await expect(line).toHaveCSS('opacity', '1');
  const shoot = async () => {
    const b = (await line.boundingBox())!;
    // Its text's part: past the checkbox, inside its bottom border.
    const box = {
      x: Math.round(b.x + 40),
      y: Math.round(b.y + 1),
      w: Math.round(b.width - 60),
      h: Math.round(b.height - 3),
    };
    return { box, data: (await page.screenshot({ type: 'png' })).toString('base64') };
  };
  const rest = await shoot();
  // On up: the card grows; held there.
  await f.down(x, y0);
  for (let d = 4; d <= 120; d += 4) await f.move(x, y0 - d);
  await page.waitForTimeout(200);
  const st = await scroller.evaluate((s) => Math.round(s.getBoundingClientRect().top));
  const held = await shoot();
  // (It's the case: the line well below the scroller's top, where the text isn't faded.)
  expect(held.box.y - st).toBeGreaterThan(100);
  if (OUT) writeFileSync(`${OUT}/held.png`, Buffer.from(held.data, 'base64'));
  if (OUT) writeFileSync(`${OUT}/rest.png`, Buffer.from(rest.data, 'base64'));
  if (OUT) writeFileSync(`${OUT}/boxes.json`, JSON.stringify([rest.box, held.box]));
  await f.up();
  const decoder = await browser.newPage();
  const grey = (shot: typeof rest) =>
    decoder.evaluate(async ({ data, box }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const k = img.width / 390;
      const px = ctx.getImageData(box.x * k, box.y * k, box.w * k, box.h * k).data;
      const out: number[] = [];
      for (let i = 0; i < px.length; i += 4) out.push((px[i]! + px[i + 1]! + px[i + 2]!) / 3);
      return out;
    }, shot);
  const [a, b] = [await grey(rest), await grey(held)];
  // Nothing of it above where its surface starts (jlmcOMlQ: moved, not cut by a clip-path, its
  // text pulled back full screen and its grip were drawn over the rows above): down a column in
  // its padding, the first rows in its colour, and the 30 rows above them as they were at rest.
  const W = PHONE.viewport.width;
  const H = PHONE.viewport.height;
  /** A column's grey per CSS px row (the screenshot is at the device's scale, k² values a px) */
  const column = async (shot: typeof rest) => {
    const g = await grey({ data: shot.data, box: { x: W - 14, y: 0, w: 1, h: H } });
    const k = Math.round(Math.sqrt(g.length / H));
    return Array.from({ length: H }, (_, y) => g[y * k * k]!);
  };
  const heldCol = await column(held);
  const surface = heldCol[Math.round(H * 0.6)]!;
  let start = 40;
  while (start < H - 8 && !heldCol.slice(start, start + 8).every((v) => Math.abs(v - surface) <= 2))
    start++;
  expect(start, 'the card grown upwards').toBeLessThan(top - 20);
  const above = (shot: typeof rest) =>
    grey({ data: shot.data, box: { x: 0, y: Math.max(0, start - 34), w: W, h: 30 } });
  const [ra, ha] = [await above(rest), await above(held)];
  const differs = ha.filter((v, i) => Math.abs(v - ra[i]!) > 24).length;
  expect(differs, `pixels changed above the card's top (${start})`).toBe(0);
  // And nothing of the text between the line and the card's top: the morph moves the text up and
  // the line back down by what full screen pulled its scroll back, and a strip of it showed there
  // (the user's screenshot, hBvJP1vi 2026-11-30 21:51).
  const strip = await grey({
    data: held.data,
    box: { x: held.box.x, y: held.box.y - 13, w: held.box.w, h: 13 },
  });
  await decoder.close();
  // (Down to the line's top edge, and faint ink too: where the two meet, a dim row showed.)
  const bright = strip.filter((v) => v > Math.min(...strip) + 20).length;
  expect(bright, 'text above the folded line').toBeLessThan(5);
  // Its ink (bright text pixels) as at rest: text under it adds ink. (Not pixel by pixel: a
  // sub-pixel move changes the letters' edges.)
  const ink = (g: number[]) => g.filter((v) => v > Math.min(...g) + 60).length;
  const [ia, ib] = [ink(a), ink(b)];
  expect(Math.abs(ib - ia) / ia, `ink at rest ${ia}, held ${ib}`).toBeLessThan(0.15);
});

test('back from full screen, its text stays where it was scrolled to', async ({ page }) => {
  // The user (hBvJP1vi, 2026-11-30 21:51): from full screen back to the card, its text always
  // jumped to the top. Laid out between full screen and the card for a measurement (no height,
  // no max), the scroller held all its text and the browser put its scroll back at 0.
  const stage = await openStage(page, 'phone-full-fold', { theme: 'dark' });
  await stage.act('open');
  await stage.settled();
  const scroller = card(page).getByTestId('inline-scroll');
  const f = await stage.finger();
  // One swipe up: full screen, and on past it the text scrolled.
  const [top, bottom] = await card(page).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [Math.round(r.top), Math.round(r.bottom)];
  });
  const y0 = bottom - 120;
  await f.down(200, y0);
  for (let d = 6; d <= top + 240; d += 6) await f.move(200, y0 - d);
  await f.up();
  await stage.settled();
  await expect(card(page)).toHaveAttribute('data-state', 'full');
  // (Let go moving: the text glides on a moment; where it comes to rest.)
  let at = -1;
  await expect
    .poll(async () => {
      const was = at;
      at = await scroller.evaluate((s) => s.scrollTop);
      return at === was;
    })
    .toBe(true);
  expect(at, 'scrolled').toBeGreaterThan(100);
  // Down from the title's folded line, as a thumb at the screen's top would.
  const line = (await card(page).getByTestId('card-folded-title').boundingBox())!;
  const y = Math.round(line.y + line.height / 2);
  await f.down(200, y);
  for (let d = 8; d <= 300; d += 8) await f.move(200, y + d);
  await f.up();
  await stage.settled();
  await expect(card(page)).toHaveAttribute('data-state', 'card');
  expect(Math.abs((await scroller.evaluate((s) => s.scrollTop)) - at)).toBeLessThan(2);
});

test('the folded line comes in with the scroll, as the title’s last line goes under it', async ({
  page,
}) => {
  // The user's pick C (hBvJP1vi): no title in sight for ~28 px of scrolling before the line came,
  // on a timer of its own. Now it comes in over the 24 px the title's last line takes to go out
  // of sight, and stays where the scroll left it.
  const stage = await openStage(page, 'phone-full-fold', { theme: 'dark' });
  await stage.act('open');
  await stage.settled();
  const line = card(page).getByTestId('card-folded-title');
  const at = (into: number) =>
    card(page).evaluate((c, into) => {
      const s = c.querySelector<HTMLElement>('[data-testid=inline-scroll]')!;
      const t = c.querySelector<HTMLElement>('[data-testid=inline-title]')!;
      const bottom = t.getBoundingClientRect().bottom - s.getBoundingClientRect().top;
      // (From where the title's last 24 px start to go out of sight at the top.)
      s.scrollTop = s.scrollTop + bottom - 24 + into;
    }, into);
  const opacity = async () => Number(await line.evaluate((e) => getComputedStyle(e).opacity));
  await at(-4);
  await expect.poll(opacity).toBe(0);
  await at(12);
  await expect.poll(opacity).toBeCloseTo(0.5, 1);
  await page.waitForTimeout(600);
  expect(await opacity(), 'where the scroll left it').toBeCloseTo(0.5, 1);
  await at(30);
  await expect.poll(opacity).toBe(1);
});
