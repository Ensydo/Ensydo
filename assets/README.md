# assets

The sources of the files every app shares: the Ensydo icon and the text font. `pnpm assets` writes
them into the apps. The apps keep their copies committed and never read this folder at build time.

- `icon/`: the icon's two master SVGs, exported from the colour tool ("Bold sheet colours"
  Artifact, **Export for repo**), and `settings.json`, the tool settings they came from (paste it
  into the tool's Import to get back to this icon).
  - `mark.svg`: the bare cube, no tile, in a square tight around it.
  - `mono.svg`: the cube in one colour with the tick cut out (its own drawing, not a framing).
  - `settings.json`: also where the framings' zooms come from (`iosZ`, `andZ`).
- `frame.ts`: makes the framings from `mark.svg` the way the tool exports them: the tile (white,
  framed for iOS, zoom `iosZ`), Android's adaptive-icon foreground (108 dp, transparent, `andZ`),
  the maskable icon (that foreground on white) and the watch's (the tile's size, transparent).
  `targets.ts` lists them (`FRAMES`).
- `fonts/`: Inter (the app's and the site's text font) and its licence: Google's cut as Fontsource
  has it (`inter-latin-*`, the site's) and the same cut with open digits (`inter-open-digits-*`, the
  app's), made by `open-digits.py`.
- `targets.ts`: every file written, from which source, at which size, padding and background. **The
  list of places the icon is used**: a new one is a new line here.
- `build.ts`: `pnpm assets` (Chromium via Playwright draws the PNGs). It also writes
  `generated.json`, the hashes of the sources and of every file it wrote.
- `assets.test.ts`: fails when a source changed without `pnpm assets`, when a written file was
  edited by hand, or when `targets.ts` and the written files disagree, and when a framing's zoom
  would let a launcher's mask crop the cube or its tick (Android's 66 of 108 dp, the maskable
  icon's 80% circle, the round icons' full circle).

## A new icon

1. In the colour tool, **Export for repo** saves `ensydo-icon.tar`. Unpack `mark.svg`, `mono.svg`
   and `settings.json` from it into `assets/icon/`
   (`tar -xf ensydo-icon.tar -C assets/icon mark.svg mono.svg settings.json`; build.ts makes the
   other framings itself).
2. `pnpm assets`.
3. Look at the result in a few places (tab, Android launcher, installed web app) and land it.

What stays by hand: the colours around the icon (the Android tile behind the foreground,
`apps/android/.../res/values*/ic_launcher_background.xml`, the shortcut circles in
`colors_native.xml`) and the brand colours (`apps/site/src/styles/tokens.css`, the web app's).

## The font

Replace the files in `fonts/` (same names; a new name is a change in `targets.ts`, and in
`apps/web/src/app.html`, `apps/web/src/routes/layout.css`, `apps/site/src/layouts/Base.astro` and
`apps/site/src/styles/tokens.css`, which load them), then `pnpm assets`.

The app's `inter-open-digits-*` files are Google's Inter with its open digits (ss01: 3, 4, 6 and 9)
as the plain ones, so the app needs no font feature turned on (with one, an element's `font`
shorthand reads '' and canvases draw other digits than the page). Everything else draws exactly as
the site's files: same source, same characters and features, Google's hinting tables kept (on Linux
they decide how the letters are spaced). From google/fonts' `ofl/inter/Inter[opsz,wght].ttf`
(commit e1d6480, sha256 `29160a80…dc559031`), in a Python with `pip install fonttools brotli`:

```sh
for s in latin latin-ext; do
  python open-digits.py 'Inter[opsz,wght].ttf' inter-$s-wght-normal.woff2 inter-open-digits-$s.woff2
done
```
