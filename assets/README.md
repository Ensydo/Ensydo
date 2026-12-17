# assets

The sources of the files every app shares: the Ensydo icon and the text font. `pnpm assets` writes
them into the apps. The apps keep their copies committed and never read this folder at build time.

- `icon/`: the icon's two master SVGs and `settings.json`.
  - `mark.svg`: the bare cube, no tile, in a square tight around it (view box `1.507 5.507 28.486
28.486`, the size the framings' zooms are set for). Ids start with `eh` (frame.ts renames them
    per framing); the cube's outline is the first `<clipPath>` and the tick the path in
    `<g clip-path="…">`, both of M, L, small circular A and Z only (assets.test.ts reads them).
  - `mono.svg`: the cube in one colour with the tick cut out: one path, outline and tick, even-odd.
  - `settings.json`: the design settings the mark was drawn from, and the framings' zooms
    (`iosZ`, `andZ`; offsets must stay 0).
- `vector.ts`: the colour mark as an Android vector drawable, framed like the foreground: both
  Android apps' adaptive-icon foreground, sharp at every density from one file. Nothing in it is
  clipped (Android may draw a `<clip-path>` without anti-aliasing): the faces are cut to the
  outline geometrically.
- `wordmark/ensydo.svg`: the name "Ensydo" as outlines (Plus Jakarta Sans 700, the site's wordmark
  font), for the README's lockup. `lockup.ts` sets it next to `mark.svg` as `LOCKUP` in
  `targets.ts` says (sizes, the gap, the colours per theme), and `pnpm assets` writes a PNG per
  GitHub theme at 1x and 2x into `docs/readme/`. PNG, not SVG: as an SVG the browser blends its edge
  pixels in sRGB, which makes the cube's light diagonals look stepped on a dark page.
- `frame.ts`: makes the framings from `mark.svg` the way the old colour tool framed them: the tile (white,
  framed for iOS, zoom `iosZ`), Android's adaptive-icon foreground (108 dp, transparent, `andZ`),
  the maskable icon (that foreground on white) and the watch's (the tile's size, transparent).
  `targets.ts` lists them (`FRAMES`).
- `fonts/`: Inter (the app's and the site's text font) and its licence: Google's cut as Fontsource
  has it (`inter-latin-*`, the site's) and the same cut with open digits (`inter-open-digits-*`, the
  app's), made by `open-digits.py`.
- `targets.ts`: every file written, from which source, at which size, padding and background. **The
  list of places the icon is used**: a new one is a new line here.
- `build.ts`: `pnpm assets` (Chromium via Playwright draws the PNGs). It also writes
  `generated.json`, the hashes of the sources and of every file it wrote. Every PNG is drawn up to
  8× larger and brought down in linear light: a browser blends edge pixels in sRGB, which makes a
  light edge on a dark colour too dark (stepped diagonals, a thinner tick). A transparent PNG made
  for a known page colour (`tune`: the README's lockup, the site's logo per theme) also gets its
  edge pixels' alpha set so the browser's own blend over that colour comes out right.
- `assets.test.ts`: fails when a source changed without `pnpm assets`, when a written file was
  edited by hand, or when `targets.ts` and the written files disagree, and when a framing's zoom
  would let a launcher's mask crop the cube or its tick (Android's 66 of 108 dp, the maskable
  icon's 80% circle, the round icons' full circle).

## A new icon

1. Replace `mark.svg` and `mono.svg` in `assets/icon/` (same view box and form as above; keep the
   cube as tall as the view box so the zooms still fit) and its settings in `settings.json`.
2. `pnpm assets`, then `pnpm --filter @ensydo/assets test` (it fails if a framing's zoom would let
   a launcher mask crop the cube or its tick).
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
