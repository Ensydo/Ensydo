# Account API keys act as the person; agents sign out per machine

Agents can't simply be API keys: an API key for an account needs the account's master key, which
opens every list. So there are both: agents for assistants, and **account API keys** for a
person's own scripts, which open everything the person can.

- **A key is 32 random bytes, shown once as `ensydo_key_<43 base64url>`.** Like a pairing code, it
  is split with `crypto_kdf`: an `auth` part goes to the server, which keeps only its SHA-256; a
  `key` part seals the person's master key (AAD binds the user and the key ID). The server stores
  the sealed master key and the key's name, sealed with a key derived from the master key (the
  client picks the key ID, so both are bound to it), in `api_keys`. Labels:
  [crypto.md](../crypto.md).
  **Why:** the same scheme as pairing, reusable until revoked; a database dump has neither the key
  nor the master key, and the server can't read key names.
- **`POST /api/auth/key { auth }`** gives a session for the person, tagged
  `sessions.api_key_id`, plus the sealed master key; the CLI (`ensydo login <server> --key <key>`)
  opens it and registers the identity (409 unless it's the account's, so a server can't put in its
  own key). An unknown key is a 404, like a used pairing code (clients take 401 for an ended
  session). 30 tries per address in 15 minutes.
- **A key's sessions can't manage keys or agents, the key blob, passkeys, sign-in methods, the
  password, other sessions, or delete the account** (`requireHuman` refuses them with `api_key`).
  They read and write everything else as the person.
  **Why:** a leaked key mustn't lock its person out or leave a way in that outlives revoking it.
- **Revoking deletes the key and every session made with it** (`on delete cascade`). The master
  key never rotates, so what a key already downloaded stays readable to whoever had it, as for a
  revoked device; the UI says so next to "for an assistant, use an agent". At most 10 keys; last
  used is the later of the last login and its sessions' last request.
- **Agents list every connection** (machine, last active) with its own Sign out
  (`DELETE /api/agents/:id/sessions/:session`); "Sign out everywhere" shows with two or more. The
  Settings section is **Agents & API**.
