# Contributing to Ensydo

Thanks for your interest! Ensydo is built in the open. Pull requests are coming soon: we'll
accept them once a contributor license agreement (CLA) is in place, and this file will say how to
sign it. Until then, issues are welcome:

- **Bugs and ideas** go in [issues](https://github.com/Ensydo/Ensydo/issues). For a bug, say what you did, what you expected and what
  happened, with the app (web, Android, desktop, extension, CLI), its version (Settings › About)
  and your platform. Screenshots help.
- **Security issues** don't go in issues: see [SECURITY.md](SECURITY.md).
- **Questions** about using or self-hosting Ensydo: the guide at [ensydo.com/docs](https://ensydo.com/docs/),
  then an issue, or support@ensydo.com.

You're welcome to build, run and change Ensydo for yourself under the [AGPL-3.0](LICENSE).

## Building and testing

You need Node 24, pnpm (through corepack: `corepack enable`), Rust (rustup; the server) and Docker (for Postgres and the
end-to-end tests), and [Mailpit](https://mailpit.axllent.org) on the PATH for the end-to-end tests.

```sh
git clone https://github.com/Ensydo/Ensydo.git && cd Ensydo
pnpm install          # everything, and the git hooks (.githooks)
pnpm dev              # Postgres, the API server and the web app at http://localhost:5173
pnpm check            # types, lint, formatting, unused code, dependency licenses
pnpm test             # unit and integration tests (the server's need `pnpm db:up`)
pnpm test:e2e         # Playwright end-to-end tests of the web app
pnpm build            # the web app into apps/web/build (the server: cargo build in crates/)
```

Sign up in the dev app with any email and password: dev sends no mail. Each app has its own
README for its build (`apps/android`, `apps/desktop`, `apps/extension`, `apps/cli`); the website
is `apps/site`.

[docs/development.md](docs/development.md) has every command in depth (ports, test instances,
coverage floors, motion checks, patched dependencies), [AGENTS.md](AGENTS.md) the rules the code
follows (invariants, commit messages, UI conventions), and [docs/architecture.md](docs/architecture.md)
the map of the code. Read [docs/crypto.md](docs/crypto.md) before touching anything near keys,
sync or sharing.

## Rules worth knowing first

- The server never sees plaintext content or keys, and never needs them.
- The app works offline and without a server; sync is an add-on.
- Data is never lost: formats are migrated, not dropped.
- Commit subjects are [conventional commits](https://www.conventionalcommits.org/)
  (`fix(web): …`); the `commit-msg` hook checks them.
- Nothing secret or private goes into the repo: the `pre-push` hook runs `dev/public-check`.
