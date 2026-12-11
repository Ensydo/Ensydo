/// <reference lib="dom" />
/**
 * The store listings' pictures (store/listing.md › Screenshots): five screenshots at 1280×800 and
 * the 440×280 promo tile, into store/shots/ (not committed). The popup and the pages are the real
 * extension, logged in to a made-up password account on a test server (made over its API,
 * dev/account.ts), photographed at 2× and laid out in a drawn browser window next to a caption.
 * Like dev/smoke.ts:
 *
 *   TEST_INSTANCE=n pnpm --filter @ensydo/server exec tsx dev/e2e-server.ts   # API on 8790 + 10·n
 *   ENSYDO_DEFAULT_SERVER=http://127.0.0.1:<port> pnpm --filter @ensydo/extension build
 *   SERVER=http://127.0.0.1:<port> pnpm --filter @ensydo/extension exec tsx dev/store-shots.ts
 */
import { chromium, expect, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { passwordAccount, PASSWORD } from './account';

const dist = fileURLToPath(new URL('../dist', import.meta.url));
const out = fileURLToPath(new URL('../store/shots', import.meta.url));
const server = process.env.SERVER ?? 'http://127.0.0.1:8790';
/** What the drawn address bar shows: the page really comes from the test server. */
const SHOWN_HOST = 'plotandpot.example';
const ARTICLE_TITLE = 'Tomatoes on a balcony: what actually works';
/** The made-up account's tasks for today. */
const TODAY = [
  'Order internet for the new flat',
  'Send the invoice to Mara',
  'Pick up the dry cleaning',
  'Water the seedlings',
];
const QUICK_ADD = 'Call Anna tomorrow 9am #home';

const paragraphs = [
  'Six square metres of concrete, four storeys up, a wall that gets sun until three: that was the plan for this summer, and it gave us more tomatoes than we could eat.',
  'Pick a compact variety. Cherry and bush tomatoes stay under a metre and fruit early; the tall vine types want a two-metre cane and a wind break most balconies lack.',
  'Use the biggest pot you can carry. Twenty litres per plant is the minimum, and dark pots in full sun cook the roots by July, so stand them in a wooden box or wrap them.',
  'Water in the morning, deeply, then not again until the top two centimetres are dry. Uneven watering is what splits the fruit and brings blossom-end rot.',
  'Feed weekly once the first flowers open, with a liquid feed high in potassium. Before that, compost in the pot is plenty.',
];
const ARTICLE = `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>${ARTICLE_TITLE}</title><style>
  body { margin: 0; font: 17px/1.65 Georgia, 'Times New Roman', serif; color: #1f2420; background: #fbfaf6; }
  nav { display: flex; gap: 22px; align-items: center; padding: 18px 48px; border-bottom: 1px solid #e6e2d8;
    font: 600 14px/1 system-ui, sans-serif; color: #4b5a4e; }
  nav b { font: 700 20px/1 Georgia, serif; color: #2f6b3a; margin-right: auto; }
  article { max-width: 640px; margin: 0 auto; padding: 36px 48px 80px; }
  .kicker { font: 600 12px/1 system-ui, sans-serif; letter-spacing: .12em; text-transform: uppercase; color: #2f6b3a; }
  h1 { font-size: 38px; line-height: 1.15; margin: 12px 0 10px; }
  .by { font: 14px/1.4 system-ui, sans-serif; color: #6b736c; margin-bottom: 26px; }
  .hero { height: 170px; border-radius: 10px; margin-bottom: 26px;
    background: linear-gradient(135deg, #c8e0b4 0%, #7fb069 45%, #e4572e 46%, #e4572e 52%, #7fb069 53%, #3d7a45 100%); }
  p { margin: 0 0 18px; }
  ::selection { background: #b4d5fe; }
</style></head><body>
<nav><b>Plot &amp; Pot</b><span>Grow</span><span>Cook</span><span>Small spaces</span></nav>
<article><div class="kicker">Small spaces</div><h1>${ARTICLE_TITLE}</h1>
<div class="by">By Jo Marten · 6 min read</div><div class="hero"></div>
${paragraphs.map((p) => `<p>${p}</p>`).join('\n')}
</article></body></html>`;

const png = (buf: Buffer) => `data:image/png;base64,${buf.toString('base64')}`;
const icon = png(readFileSync(join(dist, 'icons/icon-128.png')));

mkdirSync(out, { recursive: true });
const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'ext-')), {
  channel: 'chromium',
  headless: true,
  deviceScaleFactor: 2,
  viewport: { width: 860, height: 700 },
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
});
await context.route(`${server}/articles/*`, (route) =>
  route.fulfill({ contentType: 'text/html; charset=utf-8', body: ARTICLE }),
);
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const id = new URL(worker.url()).host;
  const url = (page: string) => `chrome-extension://${id}/${page}`;

  // A made-up password account: its password logs in and unlocks, then its recovery key.
  const email = `jo-${Date.now()}@example.test`;
  await passwordAccount(server, email);
  const app = await context.newPage();
  await app.goto(url('app.html'));
  await app.getByLabel('Email').fill(email);
  await app.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await app.getByTestId('login-submit').click();
  const key = (await app.getByTestId('recovery-key').textContent())!.trim();
  await app.getByTestId('rk-next').click();
  await app.getByLabel('Recovery key', { exact: true }).fill(key);
  await app.getByRole('button', { name: 'Finish setup' }).click();
  // "Log in faster next time" where the browser can make passkeys: skipped.
  const passkeyStep = app.getByTestId('passkey-step');
  const inbox = app.getByTestId('list');
  await expect(inbox.first().or(passkeyStep)).toBeVisible({ timeout: 20_000 });
  if (await passkeyStep.isVisible()) await passkeyStep.getByTestId('passkey-step-skip').click();
  await expect(inbox).toHaveText([/Inbox/]);

  const article = await context.newPage();
  await article.goto(`${server}/articles/balcony-tomatoes`);
  const tabId = await worker.evaluate(
    async (u) => (await chrome.tabs.query({ url: u }))[0]!.id!,
    `${server}/articles/balcony-tomatoes`,
  );
  const popup = async () => {
    const p = await context.newPage();
    await p.setViewportSize({ width: 420, height: 640 });
    await p.goto(url(`popup.html?tab=${tabId}`));
    return p;
  };
  /** The popup as the browser draws it: its own box, at 2×. */
  const shoot = (p: Page) => p.locator('[role=presentation]').first().screenshot();

  // Today's tasks, through the popup's quick add.
  let p = await popup();
  for (const title of TODAY) {
    await p.getByPlaceholder(/./).fill(`${title} today`);
    await p.keyboard.press('Enter');
    await expect(p.getByRole('button', { name: title, exact: true })).toBeVisible({
      timeout: 20_000,
    });
  }
  await p.close();

  // 1. The popup on an article, Save focused, Today below.
  p = await popup();
  await expect(p.getByRole('button', { name: /Save this page/ })).toBeFocused();
  await expect(p.getByRole('button', { name: TODAY[3], exact: true })).toBeVisible();
  const page1 = await article.screenshot();
  await stage(1, 'Save any page as a task', page1, await shoot(p));

  // 2. Saved: the dates, Open and Undo.
  await p.keyboard.press('Enter');
  await expect(p.getByText('Saved to Inbox')).toBeVisible();
  await expect(p.getByRole('button', { name: ARTICLE_TITLE, exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await p.mouse.move(0, 0);
  await stage(2, 'Pick a day, or undo', page1, await shoot(p));
  await p.close();

  // 3. A quote selected on the page, the context menu drawn over it (headless has none).
  const box = await article.evaluate(() => {
    const el = document.querySelectorAll('article p')[1]!;
    const text = el.firstChild!;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, el.textContent!.indexOf(';') + 1);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
    const r = range.getClientRects();
    const last = r[r.length - 1]!;
    return { x: last.right, y: last.bottom };
  });
  await stage(3, 'Right-click to save a link or a quote', await article.screenshot(), null, box);

  // 4. Today: one ticked off, a task being typed.
  // On another page (this one is saved), photographed right after the tick, before the next sync
  // takes the task away.
  await article.goto(`${server}/articles/balcony-tomatoes?page=2`);
  const page4 = await article.screenshot();
  p = await popup();
  await p.getByPlaceholder(/./).fill(QUICK_ADD);
  await p.getByRole('checkbox', { name: 'Mark as done' }).nth(1).click();
  await stage(4, "Tick off what's due today", page4, await shoot(p));
  await p.close();

  // 5. The saved page in the app, dark: its article as the description. The window's size, and
  // no Get started checklist (as e2e/helpers.ts hides it).
  await app.evaluate(() =>
    localStorage.setItem(
      'ensydo:started',
      JSON.stringify({ done: {}, skipped: {}, hidden: new Date().toISOString() }),
    ),
  );
  await app.setViewportSize({ width: 860, height: 636 });
  await app.emulateMedia({ colorScheme: 'dark' });
  await app.goto(url('app.html'));
  const row = app.getByTestId('task').filter({ hasText: ARTICLE_TITLE });
  await expect(row).toBeVisible({ timeout: 20_000 });
  const r = (await row.boundingBox())!;
  await app.mouse.click(r.x + r.width - 40, r.y + r.height / 2);
  await expect(app.getByText('Pick a compact variety', { exact: false }).first()).toBeVisible();
  // The title shows as its link again once nothing in it has focus.
  await app.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await app.mouse.move(0, 0);
  await stage(
    5,
    'End-to-end encrypted, in your Ensydo account',
    await app.screenshot(),
    null,
    null,
    {
      dark: true,
      url: 'ensydo',
    },
  );

  await tile();
  console.log(`store shots in ${out}`);
} finally {
  await context.close();
}

/**
 * One store picture: the caption on the left, a browser window with the page (and the popup
 * under its toolbar icon, or a context menu at `menu`) on the right. Laid out at 1×, the 2×
 * pictures scaled into it.
 */
async function stage(
  n: number,
  caption: string,
  page: Buffer,
  pop: Buffer | null,
  menu: { x: number; y: number } | null = null,
  opts: { dark?: boolean; url?: string } = {},
) {
  const dark = opts.dark ?? false;
  const address = opts.url
    ? 'chrome-extension://…/app.html'
    : `${SHOWN_HOST}/grow/balcony-tomatoes`;
  const s = await (context as BrowserContext).newPage();
  await s.setViewportSize({ width: 1280, height: 800 });
  // The popup is drawn at half its 2× pixel size.
  const popSize = pop ? await size(s, pop) : null;
  const win = { x: 390, y: 60, w: 860, h: 680 };
  await s.setContent(`<!doctype html><html><head><style>
    * { box-sizing: border-box; }
    body { margin: 0; width: 1280px; height: 800px; overflow: hidden; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
      background: ${dark ? 'radial-gradient(circle at 20% 20%, #2a2f2b, #121413)' : 'radial-gradient(circle at 20% 20%, #f4f1e8, #e7e2d4)'}; }
    .cap { position: absolute; left: 56px; top: 0; bottom: 0; width: 300px; display: flex; flex-direction: column; justify-content: center; gap: 22px; }
    .cap img { width: 72px; height: 72px; }
    .cap h1 { margin: 0; font-size: 40px; line-height: 1.12; font-weight: 700; letter-spacing: -.01em; color: ${dark ? '#f4f4f2' : '#171717'}; }
    .win { position: absolute; left: ${win.x}px; top: ${win.y}px; width: ${win.w}px; height: ${win.h}px; border-radius: 12px; overflow: hidden;
      background: #fff; box-shadow: 0 30px 70px rgba(0,0,0,.28), 0 0 0 1px rgba(0,0,0,.12); }
    .bar { height: 44px; display: flex; align-items: center; gap: 10px; padding: 0 14px; background: ${dark ? '#2b2d2c' : '#eceae4'}; }
    .dots { display: flex; gap: 7px; } .dots i { width: 12px; height: 12px; border-radius: 50%; background: #ff5f57; }
    .dots i:nth-child(2) { background: #febc2e; } .dots i:nth-child(3) { background: #28c840; }
    .url { flex: 1; height: 30px; border-radius: 15px; background: ${dark ? '#1b1c1c' : '#fff'}; color: ${dark ? '#c9c9c6' : '#444'};
      font-size: 13px; display: flex; align-items: center; padding: 0 14px; margin-left: 12px; }
    .ext { width: 30px; height: 30px; border-radius: 6px; display: grid; place-items: center; background: ${pop || menu ? (dark ? '#3a3c3b' : '#d9d6cd') : 'transparent'}; }
    .ext img { width: 18px; height: 18px; }
    .page { position: absolute; top: 44px; left: 0; width: ${win.w}px; height: ${win.h - 44}px; overflow: hidden; }
    .page img { width: ${win.w}px; display: block; }
    .pop { position: absolute; right: 10px; top: 46px; border-radius: 10px; overflow: hidden;
      box-shadow: 0 12px 40px rgba(0,0,0,.25), 0 0 0 1px rgba(0,0,0,.14); }
    .pop img { display: block; }
    .menu { position: absolute; width: 270px; white-space: nowrap; padding: 6px 0; border-radius: 8px; background: #fff; font-size: 13px; color: #202124;
      box-shadow: 0 8px 28px rgba(0,0,0,.22), 0 0 0 1px rgba(0,0,0,.1); }
    .menu div { height: 30px; display: flex; align-items: center; gap: 10px; padding: 0 14px; }
    .menu hr { border: 0; border-top: 1px solid #e3e3e3; margin: 6px 0; }
    .menu .on { background: #e8eaed; } .menu img { width: 16px; height: 16px; } .menu .gap { width: 16px; }
  </style></head><body>
    <div class="cap"><img src="${icon}" alt=""><h1>${caption}</h1></div>
    <div class="win">
      <div class="bar"><span class="dots"><i></i><i></i><i></i></span><span class="url">${address}</span>
        <span class="ext"><img src="${icon}" alt=""></span></div>
      <div class="page"><img src="${png(page)}" alt=""></div>
      ${pop && popSize ? `<div class="pop"><img src="${png(pop)}" style="width:${popSize.w / 2}px;height:${popSize.h / 2}px" alt=""></div>` : ''}
      ${
        menu
          ? `<div class="menu" style="left:${Math.min(menu.x + 8, win.w - 280)}px;top:${Math.min(menu.y + 44 + 6, win.h - 200)}px">
              <div><span class="gap"></span>Copy</div>
              <div><span class="gap"></span>Search for “Pick a compact…”</div>
              <div><span class="gap"></span>Print…</div><hr>
              <div class="on"><img src="${icon}" alt="">Save selection to Ensydo</div><hr>
              <div><span class="gap"></span>Inspect</div></div>`
          : ''
      }
    </div></body></html>`);
  // Laid out at 1×: the 2× pictures are scaled down into it, so their text stays sharp.
  await s.screenshot({ path: join(out, `${n}.png`), scale: 'css' });
  await s.close();
  console.log(join(out, `${n}.png`));
}

/** A PNG's size in pixels. */
async function size(page: Page, buf: Buffer) {
  return page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    return { w: img.naturalWidth, h: img.naturalHeight };
  }, png(buf));
}

/** The small promo tile: the icon and the line on the brand colour. */
async function tile() {
  const s = await context.newPage();
  await s.setViewportSize({ width: 440, height: 280 });
  await s.setContent(`<!doctype html><html><body style="margin:0;width:440px;height:280px;display:flex;flex-direction:column;
    align-items:center;justify-content:center;gap:18px;background:#171717;font-family:system-ui,-apple-system,'Segoe UI',sans-serif">
    <img src="${icon}" style="width:96px;height:96px" alt="">
    <div style="color:#fafafa;font-size:30px;font-weight:700;letter-spacing:-.01em">Save pages as tasks</div>
  </body></html>`);
  await s.screenshot({ path: join(out, 'promo-440x280.png'), scale: 'css' });
  await s.close();
}
