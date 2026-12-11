---
title: Users and admins
description: Inviting people, admin rights, and the server’s admin commands.
---

The first account on a new server is its admin; with `ENSYDO_SETUP_TOKEN` set, only the account
made with the link `/join#token=<token>` can be, and until then nobody else can sign up
([Configuration](/docs/self-hosting/configuration/)). Admins find **Admin** in the app: they
invite people (the link is emailed, with SMTP, and shown once to copy; it works once, for 14 days,
with any email address), see every account (email, sign-in methods, last activity, storage; never content),
make other admins, and block or delete accounts.

## Sharing with people who aren't here yet

Someone shares a list with an address nobody uses on the server yet: with open sign-up and SMTP,
the server emails them a sign-up link, and once they've signed up the list's invitation reaches them
by itself. On an invite-only server it asks the admins instead: the address shows under
**Admin › Invitations › Asked to invite**, to invite or dismiss.

Sharing finds only accounts with a confirmed email, so nobody receives lists meant for an address
they don't own. **By default every address counts as confirmed** as soon as it's typed: fine for a server only people you know can reach. With
`ENSYDO_EMAILS_VERIFIED=false` (it needs SMTP), people prove theirs with a 6-digit code mailed to
them at sign-up and on an email change; accounts that still have to (from before codes) confirm with a code in Settings, and can't invite anyone until then. Set it,
or use invite-only sign-up, if strangers can reach your server: otherwise anyone can register
someone else's address first and receive the invitations meant for them.

## Who can be found

On a server for people who know each other, typing an address in the share dialog finds that
person's account. On a server strangers can reach, that would tell anyone who has an account.
`ENSYDO_USER_DISCOVERY` decides: with `off`, the share dialog only suggests people you're in a
list with or have shared with before, and any other address gets an invitation they accept first
(in the app, and by email with SMTP), whether it has an account or not. Only after they accept
does the inviter's app learn the account and send the list's keys. Declining looks to the inviter
just like nobody having the address. The default, `auto`, is `off` when the server proves
addresses (`ENSYDO_EMAILS_VERIFIED=false` with SMTP) and `on` otherwise.

## Admin commands

The same without signing in, plus a few maintenance commands. Run them in the app’s container:

```sh
docker compose -f compose.example.yaml exec app node dist/cli.js <command>
```

| Command                            | What it does                                                                                                    |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `invite <email>`                   | Prints an invitation link. Works once, for 14 days.                                                             |
| `set-password <email>`             | Sets a password from stdin (`exec -T … <<< 'new password'`), creating the account if needed. Ends its sessions. |
| `set-role <email> admin\|user`     | Makes someone an admin, or not.                                                                                 |
| `block <email>`, `unblock <email>` | Ends their sessions and refuses their logins.                                                                   |
| `delete-user <email>`              | Deletes the account. Shared lists they owned pass to the longest-standing member.                               |
| `migrate`                          | Migrates the database; only needed with `ENSYDO_MIGRATE_ON_START=false`.                                        |
| `new-epoch`                        | After restoring a database dump: devices pull everything again and push back what the dump lacks.               |

## What an admin can’t do

Read anyone’s data, or unlock it for them. After `set-password`, the person unlocks once with their
recovery key. Someone who lost both password and recovery key has lost their data. See
[Encryption](/docs/encryption/).
