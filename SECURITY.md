# Security policy

Ensydo's promise is that the server can't read your data. If you find a way around that, or any
other vulnerability, please tell us privately first.

## Reporting a vulnerability

- **Email:** support@ensydo.com, with "Security" in the subject.
- **Or** use GitHub's private vulnerability reporting ("Report a vulnerability" under the
  repository's Security tab).

Please don't open a public issue for a vulnerability. Include what's affected (app, version,
platform), the steps to reproduce it, and what an attacker gains. A proof of concept helps.

## What's in scope

- **The end-to-end encryption claims** in [docs/crypto.md](docs/crypto.md) and
  [docs/crypto-details.md](docs/crypto-details.md): anything that lets the server, its operator, or
  someone with the database read content, keys or passwords it shouldn't, forge or swap data
  without the clients noticing, or reach a shared list it wasn't given.
- **The server** (`crates/ensydo-server`): authentication, sessions, passkeys, sharing, invitations,
  attachments, rate limits, anything that crosses accounts.
- **The apps:** web (`apps/web`), Android and Wear OS (`apps/android`), desktop (`apps/desktop`),
  the browser extension (`apps/extension`), the CLI (`apps/cli`), and the shared code in
  `packages/`.
- **The hosted instance** at app.ensydo.com, as far as it runs this code. Don't test against other
  people's accounts or data, and don't degrade the service (no load tests, no spam).

Out of scope: what the docs already name as a known limit (such as the metadata the server sees
by design, listed in docs/crypto.md), attacks that need a compromised device or browser,
self-hosted instances' own configuration, and reports from automated scanners without a working
exploit.

## What to expect

There's no bug bounty. Responses are best effort: we aim to confirm a report within a few days,
keep you posted while we fix it, and credit you in the release notes if you'd like. Please give us
reasonable time to ship a fix before you publish.

## Supported versions

Only the newest release gets security fixes. The apps update themselves; self-hosters should
follow the releases.
