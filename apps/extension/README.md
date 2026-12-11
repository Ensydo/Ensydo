# Browser extension (web clipper)

Saves the page you're on as a task, and shows what's due today. Modelled on
[One-Click TickTick](https://github.com/chrschorn/one-click-ticktick): instant feedback, the
work happens in the background.

- **Click the icon** (or Alt+Shift+S): the popup opens with a big "Save this page" button at the
  top (focused, so Enter saves). Saving takes the page's title linking to it, the default date and
  list, and the selected text as a quote in the description, or without a selection the page's
  article (its main text, as Markdown, like One-Click TickTick's page content). Then the popup
  offers other dates (Today, Tomorrow, Next week, No date), Open and Undo. On a page that's saved
  already it says so instead.
- **One-click** (a switch in the settings, off by default): opening the popup saves the page at
  once, without the Save button. The popup shows "Saved to …" with Open, Undo and the dates, and
  closes by itself after 4 seconds unless the pointer moves into it or a key is pressed; the icon
  shows a tick.
- **Below that, Today:** today's and overdue tasks; a tick marks one done, a click opens it in the
  web app. A field adds a task, read like the app's quick add (`#tag`, `~list`, dates).
- **Right click:** "Save page / link / selection to Ensydo" saves without the popup; the icon shows
  a tick for a moment.
- **Settings** (the gear in the popup): the date (Today by default) of saved pages, the list for new tasks (the Inbox; saved pages and tasks typed into the field),
  whether the page content goes into the description (on by default), and one-click. They're kept in `chrome.storage.local` (this browser only), like the rest.

Chromium browsers (Chrome, Brave, Edge) and Firefox (128 or later).

## Store listings

Texts, pictures and privacy answers for the Chrome Web Store and AMO: [store/listing.md](store/listing.md),
[store/privacy.md](store/privacy.md). The icons are written by `pnpm assets` ([assets/](../../assets/README.md)), the store screenshots
by `dev/store-shots.ts` (against a test server, like the smoke test). The extension sends no
diagnostics, whatever the account's setting.

## How it works

The extension is the web app's build plus a thin shell, like the Android app
([docs/architecture.md](../../docs/architecture/extension.md)):

- `app.html` is the whole web app at the extension's origin, used to log in and unlock (password,
  or "Continue with the browser", which signs in through a signed-in browser tab). From then on the device is bound
  to its session, like any other (it's listed under Devices).
- `popup.html` (route `/popup`, `ClipPopup.svelte`) never touches crypto or the network: it shows
  the snapshot from `chrome.storage.local` and writes to the queue there
  (`apps/web/src/lib/native/extension.ts`), so it's there at once.
- Bundling the whole app costs only the zip's size (about 2 MB on disk): each page loads just the
  chunks its route imports. The popup loads about 0.7 MB of JavaScript (the app 2.4 MB), most of it
  the translations and Svelte; libsodium is only imported on first use (`packages/core/src/sodium.ts`).
  A separate popup-only build would still need the app for logging in, unlocking and syncing.
- `background.html` (route `/background`, `native/background.ts`, the Android app's background
  page) runs in an offscreen document whenever something is queued and every 15 minutes: it
  applies the queue, syncs and writes the snapshot.
- `sw.js` (`src/sw.ts`): saving pages (from the popup and the context menu: it reads the
  selection and the article, which takes a moment, and the popup may close before that), the
  context menu, opening and closing the background page, and `chrome.storage` for it (offscreen
  documents have none).
- `clip.js` (`src/clip.ts`): injected into the page being saved, its article as Markdown
  ([Readability](https://github.com/mozilla/readability) and
  [Turndown](https://github.com/mixmark-io/turndown)).
- **Firefox** has no offscreen documents and runs no extension service workers: `sw.js` is a
  background script there, in a page of its own, and the background page runs in an iframe in it.
  `dist-firefox` differs from `dist` only in its manifest (`background.scripts`, the add-on ID
  `extension@ensydo.com`).

## Build and install

The latest release, for https://app.ensydo.com (the `extension` release, rebuilt for every
version by `.gitea/workflows/release.yaml`, job `extension`; each `vX.Y.Z` release carries
the same files of its version):

- Chromium: [ensydo-extension.zip](https://gitea.schorn.me/chrschorn/ensydo/releases/download/extension/ensydo-extension.zip)
- Firefox: [ensydo-extension.xpi](https://gitea.schorn.me/chrschorn/ensydo/releases/download/extension/ensydo-extension.xpi),
  signed by Mozilla (unlisted), once the repo has an AMO API key (secrets `AMO_JWT_ISSUER`,
  `AMO_JWT_SECRET`); release Firefox installs only signed add-ons for good.
  [ensydo-extension-firefox.zip](https://gitea.schorn.me/chrschorn/ensydo/releases/download/extension/ensydo-extension-firefox.zip)
  is the same unsigned, for `about:debugging` → This Firefox → Load Temporary Add-on (gone after
  a restart), or Firefox Developer Edition/Nightly with `xpinstall.signatures.required` off.

```sh
pnpm --filter @ensydo/extension build     # dist/, dist-firefox/ and their zips, for https://app.ensydo.com
ENSYDO_DEFAULT_SERVER=https://… pnpm --filter @ensydo/extension build
```

Install: `chrome://extensions` (or `brave://extensions`) → Developer mode → "Load unpacked" →
the unzipped folder. To update, unzip the new build over it and press reload on the extension.

The build runs the web app's `vite build` with `KIT_APP_DIR=app` (browsers refuse files
starting with `_`) into `build/web`, moves the inline scripts into files (Manifest V3 allows no
inline scripts) and writes one HTML page per entry point, each setting its route first.

## Check

`dev/smoke.ts` loads `dist` into Chromium against a test server: logging in and setup, saving
an article from the popup (its Markdown checked), opening it again on the same page, ticking it
off, then one-click (saved as the popup opens, the tick on the icon, Undo; commands in the
file). `dev/smoke-firefox.ts` does the same with `dist-firefox` in a stock
Firefox (Playwright's own opens no extension pages, and WebDriver may not script them in
Firefox: it drives them over Firefox's remote debugging protocol). Neither covers the context
menu.
