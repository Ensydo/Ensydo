<div align="center">

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/wordmark.dark.png 1x, docs/readme/wordmark.dark@2x.png 2x">
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/wordmark.light.png 1x, docs/readme/wordmark.light@2x.png 2x">
  <img alt="Ensydo" src="docs/readme/wordmark.light@2x.png" width="287" height="80">
</picture>
<br>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/tagline.dark.svg">
  <img alt="Encrypted, synced, done." src="docs/readme/tagline.light.svg" width="270">
</picture>
</p>

A calm, fast task manager with lists, boards, a calendar and routines.<br>
End-to-end encrypted, works offline, free on all your devices, self-hostable.<br>
Sync is the paid part.

**[Demo](https://app.ensydo.com)** · **[Self-hosting](#self-hosting)** · **[Docs](apps/site/src/content/docs/docs/)** · **[Releases](https://github.com/Ensydo/Ensydo/releases)** · **[Website](https://ensydo.com)**

[![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0--only-blue)](LICENSE)
[![Latest release](https://img.shields.io/github/v/release/Ensydo/Ensydo?label=release)](https://github.com/Ensydo/Ensydo/releases/latest)
[![Platforms: web, Android, Wear OS, Windows, Linux](https://img.shields.io/badge/platforms-web%20%7C%20Android%20%7C%20Wear%20OS%20%7C%20Windows%20%7C%20Linux-informational)](https://github.com/Ensydo/Ensydo/releases)

</div>

<br>

> [!NOTE]
> Ensydo is opening up step by step. The code, self-hosting, the docs in this repo and the [demo](https://app.ensydo.com) (no account needed, your data stays on your device) are open now; the website and new Sync accounts follow soon.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/hero.dark.png">
  <img alt="Ensydo on a desktop browser, an Android phone and a Wear OS watch" src="docs/readme/hero.light.png">
</picture>

## Self-hosting

One Docker image serves the API and the web app; it needs Postgres and a reverse proxy with HTTPS in front. You need Docker with Compose and a domain.

```sh
git clone https://github.com/Ensydo/Ensydo.git
cd Ensydo
cp .env.example .env    # set POSTGRES_PASSWORD, ENSYDO_DATA_KEY and ENSYDO_APP_URL
docker compose -f compose.example.yaml up -d --build
```

Point your reverse proxy at port 8080 on the same machine (the compose file publishes it on `127.0.0.1` only; see the comment there for a proxy elsewhere), open `ENSYDO_APP_URL` and sign up: the first account becomes the server's admin. Back up the database and the `files` volume yourself ([backups](https://ensydo.com/docs/self-hosting/backups/)).

The [self-hosting guide](https://ensydo.com/docs/self-hosting/quick-start/) covers the rest: [every setting](https://ensydo.com/docs/self-hosting/configuration/), the reverse proxy, sign-in, users and admins, backups and upgrading. It's also in this repo, under [apps/site/src/content/docs/docs/self-hosting](apps/site/src/content/docs/docs/self-hosting).

## How it works

- [Cryptography](docs/crypto.md): what's encrypted, with which keys, and what the server sees ([in detail](docs/crypto-details.md))
- [Architecture](docs/architecture.md) and [decisions](docs/decisions.md): how it's built and why
- [Security policy](SECURITY.md): reporting a vulnerability privately

## Contributing

Issues with bugs and ideas are welcome; pull requests will open once a contributor license agreement is in place. See [CONTRIBUTING.md](CONTRIBUTING.md), also for building and testing.

## License

[AGPL-3.0-only](LICENSE). If you run a modified version as a service, you have to offer its users the source of your version.

Contact: support@ensydo.com
