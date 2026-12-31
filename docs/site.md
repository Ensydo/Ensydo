# The website (apps/site)

Astro, static: the marketing pages at `/` and `/download/`, the user guide at `/guide/`, the docs
at `/docs/`. `pnpm --filter @ensydo/site dev` or `build` into `dist/`. It's the website at
https://ensydo.com.

## Colours and font

Only `src/styles/tokens.css` (brand `--brand-*` at its top, light and dark). Everything orange
derives from them, and the marketing pages (`site.css`) and the docs (`docs-theme.css`, Starlight's
scales mapped onto the tokens) both read it, so they look the same.

## Themes (`src/lib/scheme.ts`)

The marketing pages (home with its pricing, features, download, privacy) are **light only**:
`data-theme="light"` in the HTML, one `theme-color`, light shots, whatever the system is set to.
The marketing pages have no theme switch. Everything developer-facing (the guide, the docs:
self-hosting, the CLI and API pages, the changelog) keeps **light and dark**, in the graphite dark
tokens, not navy, with the theme switch: it follows the system (`prefers-color-scheme`) until the
reader picks Light or Dark (the header's sun/moon button, the phone menu, Starlight's menu in the
docs; one pick, `starlight-theme` in localStorage, for all of them; switching back to the system's
theme forgets it). **Why:** a dark marketing page was hard to make look good,
while the developer pages are read longer, often at night. `followsSystem()` decides by path
(`/guide`, `/docs`); a new developer page goes under one of them. `test/theme.spec.ts` checks both
halves.

## Languages (`src/i18n.ts`)

- English at `/`, German under `/de/` with the same page names (marketing pages and guide; the
  docs stay English, linked with "(Englisch)").
- A page's body is a view in `src/views/` with its text as one `pick(lang, { en, de })` object
  (`pages/x.astro` and `pages/de/x.astro` are wrappers). Guide topics have a German twin in
  `src/content/guide/de/` (the build stops without one, `lib/guide.ts`).
- German is informal (du), adapted not word for word, and names every app label exactly as
  `apps/web/messages/de.json` does.
- The language follows the system's, but only ever English → German by itself (a redirect away
  from `/de/` would drop the German pages from search). A pick in the header's language menu holds
  on every page (`site-language`, and the developer pages' `starlight-theme`, in localStorage).
- `test/language.spec.ts` checks the twins, hreflang and the redirect rule.

## The header

- The bar: Features, Pricing, Download, a Resources menu (Privacy, Guide, Docs), the two icons,
  GitHub as its mark plus stars (never the word).
- The language menu is a globe icon: System and one line per language. The developer pages also
  have the theme's sun/moon button (see Themes). Both end the ☰ menu on phones; nothing in the
  footer.

## Layout checks

`apps/site/test/layout.spec.ts`, CI job `site`: on the built site at 1280 px and phone widths, the
download cards share one height, the two privacy cards too while they sit side by side (stacked,
each is as tall as its list), and no page scrolls sideways. Run
`build`, then `pnpm --filter @ensydo/site test:layout` (it serves `dist/` with `test/serve.ts`, not
`astro preview`, which detaches into the background when run non-interactively). A layout
promise the site makes gets a check there.

## Screenshots

They come from `pnpm marketing:shots` in `apps/web` (`e2e-marketing/`, same server and
`TEST_INSTANCE` as `pnpm test:e2e`): curated demo data (`demo.ts`, its words per language in
`text.ts`: an everyday week, nothing only some readers know) on a fixed day (Tue 2026-11-10, 9:41),
each scene in light and dark and in English and German (`<scene>.<theme>.png`,
`<scene>.de.<theme>.png`; German pages show the German ones), phones at 3×, desktop at 2×, into
`apps/site/src/assets/shots/`. The site draws the frames.

- **Every release makes them again** from the commit it releases (release.yml's `site` job, beside
  the gates; a scene that fails stops the release) and bakes them into its `ensydo-site:<version>`
  image, so the live site always shows the released app; no commit. They are also the run's
  artifact `site-shots`.
- The PNGs in the repo are only for `pnpm --filter @ensydo/site dev` and CI's
  `ensydo-site:sha-<commit>`: refresh them by hand now and then (run it, look at every picture,
  commit).
- A new scene needs its PNGs committed once (the release fails when one the repo has doesn't come
  out).

## Images

CI's `image-site` job builds the site as `ensydo-site:sha-<commit>` (`apps/site/Dockerfile`, Caddy on
8080). A release builds its own as `ensydo-site:<version>`, meant to run beside the app's image of the
same version.

The image has no shell or package manager (`FROM scratch`): only Caddy, a static binary, with its
config, the CAs and the site. `dev/serve.test.sh` checks the built image.

**Visit counts** (optional, Aq2zw1u5): every page loads `/stats/script.js`. The site can proxy an
Umami instance over HTTPS: with `ENSYDO_STATS_WEBSITE_ID`, `ENSYDO_STATS_URL` (Umami's `https://host[:port]`, no path, not even a trailing slash:
Caddy refuses a proxy upstream with a path and wouldn't start)
and `ENSYDO_STATS_KEY` set, Caddy serves Umami's tracker and its `/api/send` under `/stats/`,
proxied with the key in `X-Stats-Key` (for a proxy in front of Umami that lets in nothing else) and
the visitor's address in `X-Stats-Client-IP` (for the country: set Umami's `CLIENT_IP_HEADER` to
it; Umami keeps no addresses). Browsers only talk to the site. Any of the three unset (e2e, any
build without them): the script is empty and nothing is counted. Umami unreachable only fails
`/stats` (after 5 s); the site keeps serving. The links that open the app carry
`?ref=<campaign>` (stored with a new account: `users.signup_ref`) and `data-umami-event` names.

## Releases

The website is released with the app: the release's `site` job builds `ensydo-site:<version>`
from the commit it releases, with that commit's pages, screenshots and facts, to run beside the
app's image of the same version ([deploy/README.md](../deploy/README.md#releases)). A site-only
change goes out with the next release, so the site never shows unreleased features or settings.

- **Checks:** `pnpm --filter @ensydo/site build` and `test:layout` before merging a site change;
  CI builds the site and checks its image on every pull request.
- **Announcing a feature:** site copy that announces a new feature lands with or after that
  feature (AGENTS.md); it goes live with the release that has both.

## Guide and docs

**The user guide** (`/guide/`, how to use the app, in the site's own design:
`src/content/guide/<topic>.md`, `layouts/Guide.astro`; `shot:` names a marketing:shots picture)
and **the docs** (`/docs/`, Starlight, `src/content/docs/docs/`: self-hosting and the encryption
page, for people who run a server) are split by audience, like Ghost's help and docs. Instructions
go there, never on the marketing pages, which link to them.

- A new server setting goes into `crates/ensydo-server/env-reference.ts` (the Configuration page;
  the server's config tests, `src/config/tests.rs`, fail without it). One only Ensydo's own servers use (paid sync,
  the feedback inbox, the official app's App Links) goes into its `HOSTED_SETTINGS` instead, which
  the site doesn't show. The public docs name nothing of the
  hosted service's own setup (its hosting provider, staging, internal tools) in examples. **Why:**
  they're for self-hosters.
- **CLI & agents** (`/docs/cli/`): the command reference is `apps/cli/src/commands.ts`, the list
  `ensydo help` prints (`CommandTable.astro`; `apps/cli/src/commands.test.ts` fails on a command,
  subcommand or flag missing from it). The MCP page's tools come from
  `apps/site/src/data/mcp-tools.json`, the MCP server's own `tools/list` answer: after changing a
  tool, `pnpm --filter @ensydo/cli docs:mcp` (`src/mcp-tools.test.ts` fails until then). The site's
  builds install only the site's packages, so that list is committed rather than made at build time.
- **Changelog** (`/docs/changelog/`, `src/pages/docs/changelog.astro`): the releases since
  `FIRST_RELEASE` from git (`packages/release/src/changelog.ts`, sorted like the release notes).
  The image builds without `.git`, so CI writes the history first (`dev/git-log.sh` into
  `src/generated/`, in ci.yml's `image-site` job and release.yml's `site` job, which also names its
  coming tag); a local build runs git itself. The image job writes it only up to the last release
  tag, so the site's image stays cached between releases. The image copies only `changelog.ts` and
  `conventional.ts` of packages/release: `changelog.test.ts` fails when they import anything else.
- The Encryption page is `docs/crypto.md` itself (read by `apps/site/src/content.config.ts`):
  current state only (no dates, no history, no decision references; the history goes into
  [the decisions](decisions/)), plain explanation on top, exact below, diagrams as Mermaid blocks in the
  file (the Git host and the site draw them, the site in its theme).
  `crates/ensydo-server/ts-tests/crypto-doc.test.ts` fails when a key derivation context or domain string in
  core or the server isn't named there, so update text and diagrams with the code.
- `compose.example.yaml` and `.env.example` must keep `dev/selfhost-smoke.sh` (CI job `selfhost`)
  green and the quick start true.
