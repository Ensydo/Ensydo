# The website (apps/site)

Astro, static: the marketing pages at `/` and `/download/`, the user guide at `/guide/`, the docs
at `/docs/`. `pnpm --filter @ensydo/site dev` or `build` into `dist/`. The app serves it as
https://ensydo.com.

## Colours and font

Only `src/styles/tokens.css` (brand `--brand-*` at its top, light and dark). Everything orange
derives from them, and the marketing pages (`site.css`) and the docs (`docs-theme.css`, Starlight's
scales mapped onto the tokens) both read it, so they look the same in either theme.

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
  on every page (`site-language`, `starlight-theme` in localStorage).
- `test/language.spec.ts` checks the twins, hreflang and the redirect rule.

## The header

- The bar: Features, Pricing, Download, a Resources menu (Privacy, Guide, Docs), the two icons,
  GitHub as its mark plus stars (never the word).
- The language menu is a globe icon: System and one line per language. The theme has its own icon
  menu: System/Light/Dark. Both end the ☰ menu on phones; nothing in the footer.

## Layout checks

`apps/site/test/layout.spec.ts`, CI job `site`: on the built site at 1280 px and phone widths, the
download cards and the two privacy cards share one height and no page scrolls sideways. Run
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

- **Every release makes them again** from the commit it releases (`site.yaml`, the release's `site`
  job, beside the gates; a scene that fails stops the release) and bakes them into its
  `ensydo-site:<version>` image, so the live site always shows the released app; no commit. It
  also pushes them as `ensydo-site:shots-<commit>`, which the site deploys of that release reuse.
- The PNGs in the repo are only for `pnpm --filter @ensydo/site dev` and CI's
  `ensydo-site:sha-<commit>`: refresh them by hand now and then (run it, look at every picture,
  commit).
- A new scene needs its PNGs committed once (the release fails when one the repo has doesn't come
  out).

## Images

CI's `image` job builds the site as `ensydo-site:sha-<commit>` (`apps/site/Dockerfile`, Caddy on
8080). A release builds its own as `ensydo-site:<version>`, deployed with the app's image of the
same version.

The image has no shell or package manager (`FROM scratch`): Caddy, wireproxy and `launcher/` (a
small Go program that starts them) are static binaries. `dev/serve.test.sh` checks the built image.

**Visit counts** (Aq2zw1u5): every page loads `/stats/script.js`. With `ENSYDO_STATS_WEBSITE_ID`
and `ENSYDO_STATS_WIREGUARD` (base64 of a WireGuard config) set, the launcher starts wireproxy, a
userspace WireGuard tunnel to Umami on our own server, and Caddy serves
Umami's tracker and its `/api/send` through it under `/stats/`; browsers only talk to the site.
Unset (the dogfood, e2e, anyone else's build), the script is empty and nothing is counted. A down
tunnel only fails `/stats` (after 5 s); the site keeps serving. The links that open the app carry
`?ref=<campaign>` (stored with a new account: `users.signup_ref`) and `data-umami-event` names.

## Deploys without a release (PcP4FokL)

A push to main that changes the site (`apps/site/**`, and the changelog code its image copies:
`SITE_PATHS` in `packages/release/src/site-pin.ts`) goes to ensydo.com on its own, a few minutes
after landing; numbered releases stay for what users install.

- **Pages from main, facts from the newest release.** `.gitea/workflows/site-deploy.yaml` runs
  `site.yaml` site-only (`facts: latest`): the pages of the pushed commit, with the screenshots
  (that release's `ensydo-site:shots-<commit>`), the changelog's history up to its tag, and
  `docs/crypto*.md`, `env-reference.ts`, `commands.ts` (`FACTS_FILES`) of the newest `v*` tag.
  So ensydo.com never shows unreleased features or settings. A new `COPY` from outside
  `apps/site` in the Dockerfile must be one or the other (`site-pin.test.ts`). Image:
  `ensydo-site:site-<commit>`.
- **The pin is the box's**, like a release's: `dev/land` starts `ensydo-ship site <commit>`
  (detached, log in `~/.cache/land/site-<sha>.log`) after such a push. It waits for that run,
  writes `site_image_tag = "<release>-site.<commit12>"` and its digest into ensydo-infra's
  `envs/prod.tfvars` (the lines its push guard lets the bot push), waits for ensydo-infra's deploy
  and for `https://ensydo.com/version.json` (public through the key gate) to report the commit. A
  push from elsewhere: run `ensydo-ship site <commit>` by hand. No CI job holds a token for
  ensydo-infra (it would be a new way to push there).
- **A pin only moves forward** (releases and site deploys both write it): a new site is pinned
  only if the live site's commit is the same or an ancestor of its commit and the live site's
  release isn't newer than its own. A site deploy that finishes after a newer one changes
  nothing. A release whose commit is older than the live site's keeps that site, then runs a site
  deploy of main with its facts (its fresh screenshots), so the site never goes back and never
  keeps an older release's facts.
- **Checks:** the site's build is its only gate here (it goes live before main's CI is done);
  `pnpm --filter @ensydo/site build` and `test:layout` before landing a site change. A new file in
  `FACTS_FILES` reaches ensydo.com with the first release that has it (until then site deploys
  stop red).
- **Announcing a feature:** site copy that announces a new feature lands with or after that
  feature's release (AGENTS.md), since it goes live within minutes.

## Guide and docs

**The user guide** (`/guide/`, how to use the app, in the site's own design:
`src/content/guide/<topic>.md`, `layouts/Guide.astro`; `shot:` names a marketing:shots picture)
and **the docs** (`/docs/`, Starlight, `src/content/docs/docs/`: self-hosting and the encryption
page, for people who run a server) are split by audience, like Ghost's help and docs. Instructions
go there, never on the marketing pages, which link to them.

- A new server setting goes into `apps/server/src/env-reference.ts` (the Configuration page;
  `test/env-reference.test.ts` fails without it). One only Ensydo's own servers use (paid sync,
  the feedback inbox, the prod mirror, the official app's App Links) goes into its
  `HOSTED_SETTINGS` instead, which the site doesn't show. The public docs name nothing of the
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
  `src/generated/`, in ci.yaml's `image` job and site.yaml; a release's site job also names its
  coming tag); a local build runs git itself. The image job writes it only up to the last release
  tag, so the site's image stays cached between releases. The image copies only `changelog.ts` and
  `conventional.ts` of packages/release: `changelog.test.ts` fails when they import anything else.
- The Encryption page is `docs/crypto.md` itself (read by `apps/site/src/content.config.ts`):
  current state only (no dates, no history, no decision references; the history goes into
  [the decisions](decisions/)), plain explanation on top, exact below, diagrams as Mermaid blocks in the
  file (the Git host and the site draw them, the site in its theme).
  `apps/server/test/crypto-doc.test.ts` fails when a key derivation context or domain string in
  core isn't named there, so update text and diagrams with the code.
- `compose.example.yaml` and `.env.example` must keep `dev/selfhost-smoke.sh` (CI job `selfhost`)
  green and the quick start true.
