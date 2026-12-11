/**
 * Google Play's pictures (pictures.md): frames the app's screens (`pnpm play:shots` in apps/web,
 * e2e-marketing/play.spec.ts) for the phone screenshots and draws the feature graphic, English and
 * German, on the brand gradient. Chromium
 * (Playwright's) renders each picture from HTML, like assets/build.ts draws the icons.
 *
 *   node store/pictures.ts            frames what's in pictures/screens/
 *   node store/pictures.ts --shots    takes the screens first (a build and a test server, minutes)
 *   node store/pictures.ts --wear     takes the watch's screens first (the watch's debug build and
 *                                     the running Wear OS emulator ANDROID_SERIAL, minutes)
 *
 * Writes pictures/<lang>/<n>-<scene>.png (1080×1920), pictures/feature-<lang>.jpg
 * (1024×500, no alpha), pictures/<lang>/wear-<n>-<scene>.png (the watch's, as the emulator took
 * them: Play wants them square and bare, no frame or caption; cr66aKDC) and pictures/index.html,
 * a page showing them all (`lab publish`).
 */
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../../..');
const OUT = join(here, 'pictures');
const SCREENS = join(OUT, 'screens');

type Lang = 'en' | 'de';
const LANGS: Lang[] = ['en', 'de'];

/** The screenshots, in the listing's order: the screen (play.spec.ts) and its caption (≤ 5 words,
 *  du-form in German, like the app). */
const SHOTS: { scene: string; caption: Record<Lang, string> }[] = [
  { scene: 'today', caption: { en: 'Plan your day', de: 'Plane deinen Tag' } },
  {
    scene: 'quick-add',
    caption: { en: 'Type it, it’s scheduled', de: 'Eintippen, schon geplant' },
  },
  { scene: 'calendar', caption: { en: 'Your week at a glance', de: 'Deine Woche im Blick' } },
  {
    scene: 'task',
    caption: { en: 'Notes and checklists', de: 'Notizen und Checklisten' },
  },
  { scene: 'habits', caption: { en: 'Build good routines', de: 'Routinen aufbauen' } },
  {
    scene: 'list-dark',
    caption: { en: 'End-to-end encrypted', de: 'Ende-zu-Ende verschlüsselt' },
  },
];

/** The watch's screenshots, in the listing's order (wear/dev/play-shots.sh takes them) */
const WEAR: { scene: string; what: string }[] = [
  { scene: 'today', what: 'Today' },
  { scene: 'add', what: 'A new task from the +: added to the Inbox' },
  { scene: 'upcoming', what: 'Upcoming, a swipe away' },
  { scene: 'tick', what: 'A task ticked off' },
  { scene: 'tile', what: 'The tile' },
];
const WEAR_SCREENS = join(SCREENS, 'wear');

/** The feature graphic's line: the site's headline (apps/site src/views/Home.astro) */
const TAGLINE: Record<Lang, string> = {
  en: 'The private task manager.',
  de: 'Der private Aufgabenplaner.',
};

if (process.argv.includes('--shots'))
  execFileSync('pnpm', ['play:shots'], {
    cwd: join(repo, 'apps/web'),
    stdio: 'inherit',
    env: { ...process.env, PLAY_DIR: SCREENS },
  });

if (process.argv.includes('--wear')) {
  if (!process.env.ANDROID_SERIAL)
    throw new Error('--wear: set ANDROID_SERIAL to the watch emulator');
  const android = join(here, '../android');
  execFileSync('./gradlew', ['--no-daemon', '-q', ':wear:assembleDebug'], {
    cwd: android,
    stdio: 'inherit',
  });
  rmSync(WEAR_SCREENS, { recursive: true, force: true });
  execFileSync(join(android, 'wear/dev/play-shots.sh'), [WEAR_SCREENS], { stdio: 'inherit' });
}
/** Whether the watch's screens are there (a run with --wear once) */
const wear = WEAR.every((s) =>
  LANGS.every((l) => existsSync(join(WEAR_SCREENS, `${s.scene}.${l}.png`))),
);
/** Whether the phone's screens are there (a run with --shots once): either set alone is fine */
const phones = SHOTS.every((s) =>
  LANGS.every((l) => existsSync(join(SCREENS, `${s.scene}.${l}.png`))),
);
if (!phones && !wear) throw new Error(`no screens in ${SCREENS}: run with --shots or --wear first`);
if (!phones) console.log(`no phone screens in ${SCREENS} (--shots): only the watch's`);
const wearRel = (lang: Lang, i: number) => `${lang}/wear-${i + 1}-${WEAR[i]!.scene}.png`;

const b64 = (file: string) => readFileSync(file).toString('base64');
const font = b64(join(repo, 'assets/fonts/inter-latin-wght-normal.woff2'));
const fontExt = b64(join(repo, 'assets/fonts/inter-latin-ext-wght-normal.woff2'));
const tile = `data:image/svg+xml;base64,${b64(join(repo, 'apps/web/static/icons/icon.svg'))}`;

/**
 * The brand's colours (apps/site src/styles/tokens.css). The gradient is the dark theme's pair,
 * a step deeper than the light one, so white captions on it read (≥ 3:1, large text).
 */
const LOOK = {
  bg: 'linear-gradient(to bottom right, #e67534 10%, #bb4476)',
  ink: '#ffffff',
  sub: 'rgb(255 255 255 / 0.88)',
};

const BASE = `
  @font-face { font-family: Inter; font-weight: 100 900; src: url(data:font/woff2;base64,${font}) format('woff2');
    unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
  @font-face { font-family: Inter; font-weight: 100 900; src: url(data:font/woff2;base64,${fontExt}) format('woff2');
    unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF; }
  * { box-sizing: border-box; margin: 0; }
  html, body { width: 100%; height: 100%; }
  body { font-family: Inter, sans-serif; -webkit-font-smoothing: antialiased; overflow: hidden; }`;

/** A phone around the screen: a dark body, the screen's corners, a status bar in the screen's
 *  own top colour with the time and a camera hole (the browser's screens have none). */
const phone = (src: string, top: string, dark: boolean, w: number) => {
  const k = w / 412;
  const fg = dark ? '#fff' : '#1b1b1f';
  return `<div class="phone" style="--k:${k}">
    <div class="screen">
      <div class="status" style="background:${top};color:${fg}">
        <span>9:41</span><i class="cam"></i>
        <svg viewBox="0 0 52 16" fill="${fg}"><path d="M2 12 9 4h0l7 8Z" opacity=".9"/><path d="M20 13 30 3v10Z"/><rect x="34" y="3.5" width="15" height="9" rx="2.2" fill="none" stroke="${fg}" stroke-width="1.4"/><rect x="36" y="5.5" width="10" height="5" rx="1"/></svg>
      </div>
      <img src="${src}">
    </div>
  </div>`;
};
const PHONE_CSS = `
  .phone { --k: 1; width: calc(412px * var(--k) + 2 * 14px * var(--k)); padding: calc(14px * var(--k));
    background: #141a2e; border-radius: calc(54px * var(--k));
    box-shadow: 0 2px 4px rgb(16 24 40 / 0.12), 0 40px 80px -30px rgb(16 24 40 / 0.45); }
  .screen { border-radius: calc(40px * var(--k)); overflow: hidden; background: #fff; }
  .status { height: calc(30px * var(--k)); display: flex; align-items: center; justify-content: space-between;
    padding: 0 calc(26px * var(--k)); font: 600 calc(14px * var(--k)) / 1 Inter; position: relative; }
  .status svg { height: calc(13px * var(--k)); }
  .cam { position: absolute; left: 50%; top: 50%; width: calc(14px * var(--k)); height: calc(14px * var(--k));
    translate: -50% -50%; border-radius: 50%; background: #0b0d14; }
  .screen img { display: block; width: 100%; }`;

const screenshot = (caption: string, img: string, top: string, dark: boolean) => `
  <style>${BASE}${PHONE_CSS}
    body { background: ${LOOK.bg}; display: flex; flex-direction: column; align-items: center; }
    h1 { height: 350px; display: flex; align-items: center; justify-content: center; text-align: center;
      padding: 40px 70px 0; color: ${LOOK.ink}; font-size: 84px; font-weight: 750; line-height: 1.08;
      letter-spacing: -0.025em; text-wrap: balance; }
  </style>
  <h1>${caption}</h1>
  ${phone(img, top, dark, 596)}`;

const feature = (lang: Lang, screens: [string, string, boolean][]) => `
  <style>${BASE}${PHONE_CSS}
    body { background: ${LOOK.bg}; position: relative; }
    .lockup { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center;
      justify-content: center; gap: 18px; color: ${LOOK.ink}; }
    .name { display: flex; align-items: center; gap: 22px; font-size: 92px; font-weight: 750; letter-spacing: -0.035em; }
    .name img { width: 112px; height: 112px; border-radius: 26px;
      box-shadow: 0 1px 2px rgb(16 24 40 / 0.1), 0 14px 30px -14px rgb(16 24 40 / 0.35); }
    .line { font-size: 36px; font-weight: 550; letter-spacing: -0.01em; color: ${LOOK.sub}; }
    .side { position: absolute; top: 300px; }
    .side.l { left: -40px; rotate: -8deg; } .side.r { right: -40px; rotate: 8deg; }
  </style>
  <div class="side l">${phone(...screens[0]!, 190)}</div>
  <div class="side r">${phone(...screens[1]!, 190)}</div>
  <div class="lockup">
    <div class="name"><img src="${tile}">Ensydo</div>
    <div class="line">${TAGLINE[lang]}</div>
  </div>`;

const browser = await chromium.launch();
const written: string[] = [];
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  /** A screen as a data URL, with the colour of its top row and whether that's dark */
  const screen = async (scene: string, lang: Lang): Promise<[string, string, boolean]> => {
    const file = join(SCREENS, `${scene}.${lang}.png`);
    if (!existsSync(file)) throw new Error(`${file} is missing: run with --shots first`);
    const src = `data:image/png;base64,${b64(file)}`;
    const [top, dark] = await page.evaluate(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const c = new OffscreenCanvas(img.width, 1),
        g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const [r, gr, b] = g.getImageData(4, 0, 1, 1).data;
      return [`rgb(${r} ${gr} ${b})`, 0.2126 * r! + 0.7152 * gr! + 0.0722 * b! < 128] as const;
    }, src);
    return [src, top, dark];
  };
  const render = async (html: string, w: number, h: number, out: string, jpeg = false) => {
    await page.setViewportSize({ width: w, height: h });
    await page.setContent(html);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((i) => i.decode()));
    });
    mkdirSync(dirname(out), { recursive: true });
    await page.screenshot(
      jpeg ? { path: out, type: 'jpeg', quality: 92 } : { path: out, omitBackground: false },
    );
    written.push(out);
  };
  for (const lang of LANGS) {
    if (phones) {
      const screens = Object.fromEntries(
        await Promise.all(SHOTS.map(async (s) => [s.scene, await screen(s.scene, lang)] as const)),
      );
      for (const [i, s] of SHOTS.entries()) {
        const [src, top, dark] = screens[s.scene]!;
        await render(
          screenshot(s.caption[lang], src, top, dark),
          1080,
          1920,
          join(OUT, lang, `${i + 1}-${s.scene}.png`),
        );
      }
      await render(
        feature(lang, [screens['today']!, screens['calendar']!]),
        1024,
        500,
        join(OUT, `feature-${lang}.jpg`),
        true,
      );
    }
    if (wear)
      for (const [i, s] of WEAR.entries()) {
        mkdirSync(join(OUT, lang), { recursive: true });
        copyFileSync(join(WEAR_SCREENS, `${s.scene}.${lang}.png`), join(OUT, wearRel(lang, i)));
        written.push(wearRel(lang, i));
      }
  }
} finally {
  await browser.close();
}
copyFileSync(join(here, 'icon-512.png'), join(OUT, 'icon-512.png'));
writeFileSync(join(OUT, 'index.html'), contactSheet());
console.log(`wrote ${written.length} pictures and pictures/index.html`);

/** The review page: every picture at its size, and a phone's view of the listing */
function contactSheet() {
  const rel = (lang: Lang, i: number) => `${lang}/${i + 1}-${SHOTS[i]!.scene}.png`;
  const listing = (lang: Lang) => `
    <div class="play">
      <img class="fg" src="feature-${lang}.jpg">
      <div class="app"><img src="icon-512.png"><div><b>Ensydo</b><span>Ensydo</span></div></div>
      <div class="row">${SHOTS.map((_, i) => `<img src="${rel(lang, i)}">`).join('')}</div>
    </div>`;
  const name = (lang: Lang) => (lang === 'en' ? 'English' : 'Deutsch');
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Play pictures</title>
<style>
  :root { color-scheme: light dark; --bg: #fcfcfd; --ink: #1f2e5b; --muted: #5b6070; --line: #e6e8ec; --card: #fff; }
  @media (prefers-color-scheme: dark) { :root { --bg: #111114; --ink: #f1f1f3; --muted: #a9aab3; --line: #2c2c33; --card: #1b1b1f; } }
  body { font: 16px/1.5 system-ui, sans-serif; background: var(--bg); color: var(--ink); margin: 0; padding: 24px 16px 64px; }
  main { max-width: 1100px; margin: 0 auto; }
  h1 { font-size: 26px; margin: 0 0 4px; } h2 { font-size: 20px; margin: 40px 0 12px; } h3 { font-size: 16px; margin: 24px 0 8px; color: var(--muted); }
  p { color: var(--muted); margin: 0 0 12px; max-width: 70ch; }
  .looks { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 24px; }
  .play { background: var(--card); border: 1px solid var(--line); border-radius: 16px; overflow: hidden; max-width: 412px; }
  .play .fg { width: 100%; display: block; }
  .app { display: flex; gap: 12px; align-items: center; padding: 12px 16px; }
  .app img { width: 56px; height: 56px; border-radius: 12px; }
  .app span { display: block; font-size: 13px; color: var(--muted); }
  .row { display: flex; gap: 8px; overflow-x: auto; padding: 0 16px 16px; }
  .row img { height: 200px; border-radius: 8px; }
  .strip { display: flex; gap: 12px; overflow-x: auto; padding-bottom: 8px; }
  .strip img { height: 480px; border-radius: 6px; border: 1px solid var(--line); }
  .full img { max-width: 100%; border: 1px solid var(--line); }
  .watch { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; }
  .watch figure { margin: 0; } .watch img { width: 100%; display: block; border-radius: 6px; }
  .watch figcaption { font-size: 13px; color: var(--muted); margin-top: 4px; }
  a { color: inherit; }
</style>
<main>
<h1>Google Play pictures</h1>
<p>Generated by <code>apps/android/store/pictures.ts</code> from the demo account (made-up tasks). Tap a picture for its full size.</p>
${
  phones
    ? `<h2>As Play shows them on a phone</h2>
<div class="looks">${LANGS.map((lang) => `<div><p><b>${name(lang)}</b></p>${listing(lang)}</div>`).join('')}</div>`
    : ''
}
<h2>Icon (512×512)</h2>
<div class="full"><a href="icon-512.png"><img src="icon-512.png" width="256"></a></div>
${LANGS.map(
  (lang) => `<h2>${name(lang)}</h2>
${phones ? phoneSheet(lang) : ''}
${wearSheet(lang)}`,
).join('')}
</main>`;
}

/** The watch's screenshots on the review page, when they were taken */
function wearSheet(lang: Lang) {
  if (!wear) return '';
  return `<h3>Wear OS screenshots (square, as the emulator shows them)</h3>
<div class="watch">${WEAR.map(
    (s, i) =>
      `<figure><a href="${wearRel(lang, i)}"><img src="${wearRel(lang, i)}"></a><figcaption>${i + 1}. ${s.what}</figcaption></figure>`,
  ).join('')}</div>`;
}

/** The phone's feature graphic and screenshots on the review page, when they were taken */
function phoneSheet(lang: Lang) {
  const rel = (i: number) => `${lang}/${i + 1}-${SHOTS[i]!.scene}.png`;
  return `<h3>Feature graphic (1024×500)</h3>
<div class="full"><a href="feature-${lang}.jpg"><img src="feature-${lang}.jpg"></a></div>
<h3>Screenshots (1080×1920)</h3>
<div class="strip">${SHOTS.map((_, i) => `<a href="${rel(i)}"><img src="${rel(i)}"></a>`).join('')}</div>`;
}
