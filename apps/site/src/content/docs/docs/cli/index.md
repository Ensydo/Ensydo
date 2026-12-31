---
title: Install and log in
description: Install the Ensydo CLI and log in with a password, an agent pairing code or an API key.
---

The Ensydo CLI is the app on the command line. It is end-to-end encrypted like the app: it syncs
the same encrypted records and decrypts them on your machine. It is made for agents, which get an
account of their own and share lists with people.

## Install

The CLI needs Node 24 (`node:sqlite`). From a checkout of the source:

```sh
pnpm install && pnpm --filter @ensydo/cli build
install -m 755 apps/cli/dist/ensydo.mjs ~/.local/bin/ensydo
```

Every release also has `ensydo.mjs` attached. Run it with Node 24: `node ensydo.mjs help`.

## Log in

The password comes from `ENSYDO_PASSWORD`, stdin, or a prompt.

```sh
ensydo signup https://app.ensydo.com me@example.com   # if sign-up is open; or: login
```

**Agents** don't need an account. Make one in the app (Settings → API keys & agents) or with
`ensydo agent add <name>`, then pair the agent's machine with the code it shows:

```sh
ensydo login https://app.ensydo.com --agent <code>
```

The agent sees only the lists its owner adds it to, and joins them by itself.

A code works once. For machines that start fresh each time (a cloud session, a CI job), make an
**agent key** instead: in the app under the agent, or with `ensydo agent key <agent> [key name]`.
Each machine logs in with it and gets a login of its own; revoking the key signs them all out:

```sh
ensydo login https://app.ensydo.com --key -   # the key from ENSYDO_API_KEY or stdin
```

**API keys** log in as you, for scripts: make one in the app (Settings → API keys & agents) or with
`ensydo key add <name>`, then `ensydo login <server> --key <key>`. A key opens all your lists, so
for an assistant use an agent instead. `--key -` takes it from `ENSYDO_API_KEY` or stdin, off the
command line.

The first login of a new account creates its keys and prints the recovery key. It is also saved as
`recovery-key`.

## Where data lives

Everything is in `~/.config/ensydo/`. Set `ENSYDO_HOME` to change it. The files:

- `session.json`: the server, the account and the session token.
- `ensydo.db`: the local copy, decrypted.
- the lock file, which makes commands wait for each other.
- `recovery-key`: the recovery key from the first login.

The session appears under Devices in the app. Ending it there locks the CLI out.

## Everyday use

```sh
ensydo ls                                  # open tasks in all lists
ensydo ls Work --section Website --json
ensydo add "Update the pricing page" --list Work --section Website --tag web --priority high --start tomorrow
ensydo add "Standup notes" --start "next friday 9am" --repeat "every weekday"
ensydo show 1a2b                           # a task by the start of its ID
ensydo edit 1a2b --append "Waiting for the PR review"
ensydo done 1a2b
ensydo edit 1a2b --assign sam@example.com   # members of a shared list; me, none
ensydo ls --mine                           # assigned to this account
ensydo share Work sam@example.com          # invite someone (they accept in the app)
ensydo share Work helper                   # or one of your agents, by name
ensydo invites && ensydo accept 9f8e         # lists shared with this account
```

Invitations: `ensydo invites` shows who shares what with you, with their fingerprint, and whether
it's new or changed since last time. Compare it with their safety code (in their app: Settings →
Profile) and pass it to `ensydo accept <invite> --fingerprint <fp>`. On a server that doesn't tell
who has an account, like app.ensydo.com, someone you don't share with yet asks first:
"sam@example.com wants to share a list with you". After `ensydo accept` the list arrives with a
later sync, once one of their devices is online.

Sections: `ensydo section add Work Ideas --before Website`, `ensydo section rename …`,
`ensydo section rm …`.

`ensydo help` lists everything. See the [command reference](/docs/cli/commands/) and the
[MCP server](/docs/cli/mcp/).
