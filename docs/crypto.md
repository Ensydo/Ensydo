---
title: Encryption
description: How Ensydo encrypts everything on the devices, and what the server can and can’t see.
---

<!-- The overview of Ensydo's cryptography; crypto-details.md has it exactly. The docs site (apps/site)
shows this file as /docs/encryption/ and that one as /docs/encryption/details/;
crates/ensydo-server/ts-tests/crypto-doc.test.ts checks the two name every crypto string core and the server use; keep
them in step with the code. The diagrams are Mermaid, here in the file: Git hosts draw them, and so does
the site, in its theme. -->

Everything people put into Ensydo (tasks, lists, notes, attachments) is encrypted on their devices
before it leaves them, with keys the server never has, and it stays encrypted in what the devices
store too. The server stores ciphertext, checks who may
read and write which list, and hands out what changed. Whoever runs the server, and whoever gets
hold of its database, can’t read any of it.

```mermaid
flowchart TB
  subgraph devices["On your devices"]
    direction LR
    data["Readable data<br/><small>tasks, lists, notes, attachments</small>"]:::plain
    lock(["Encrypted here<br/><small>with keys only your devices hold</small>"]):::key
    cipher["Ciphertext"]:::cipher
    data --> lock --> cipher
  end
  subgraph server["On the server"]
    direction LR
    records["Encrypted records<br/><small>their size and when they change</small>"]:::cipher
    blob["Locked key blob<br/><small>the master key, sealed</small>"]:::cipher
    accounts["Accounts and sessions<br/><small>emails, devices, who shares what</small>"]:::plain
    records ~~~ blob ~~~ accounts
  end
  devices <-- "sync" --> server
```

## In short

**One master key per account.** It’s made on the first device. The server keeps it only sealed:
once under a key derived from the password, once under the recovery key, and once
per passkey. Each of those opens its own copy. Argon2id makes every guess at a password cost
256 MiB of memory (once its account moved at a login from an app that knows per-account parameters, before that 64 MiB; a slot made on a device with less memory costs what it records), so whoever copies the server's database can't try many. A device that has unlocked once keeps the master key
sealed with a key the server holds for that session, so it opens without asking again (offline too: it keeps a copy of that key); signing the
device out (Settings › Devices) locks it out once it next reaches the server (in a browser, a copy
of its storage still opens it: [Known limits](crypto-details.md#known-limits)).

```mermaid
flowchart TB
  password["Password<br/><small>Argon2id</small>"]:::way
  recovery["Recovery key<br/><small>shown once at setup</small>"]:::way
  passkey["Passkey<br/><small>WebAuthn PRF</small>"]:::way
  device["This device<br/><small>session key, held by the server</small>"]:::way
  mk(["Master key<br/><small>made on the first device</small>"]):::key
  password & recovery & passkey & device --> mk
  mk --> lists["List keys<br/><small>one per list, new version on removal</small>"]:::key
  mk --> identity["Identity key pairs<br/><small>X25519 and X-Wing, for sharing</small>"]:::plain
  mk --> reminder["Reminder key<br/><small>opaque reminder tokens</small>"]:::plain
  lists --> records["Tasks, lists, notes<br/><small>encrypted records</small>"]:::cipher
```

**Signing in opens nothing.** Signing in with a password only proves who someone
is. The data opens on the device, with the password, a passkey, the recovery
key or another unlocked device, and nothing typed for that is sent anywhere: a wrong one simply fails to decrypt. A password
account’s password does both jobs, so the device splits it into two keys first and sends only the
one for signing in. A passkey does both in one tap: it signs in, and its PRF output opens its own
copy of the master key.

```mermaid
sequenceDiagram
  participant D as New device
  participant S as Server
  D->>S: sign in (password or passkey)
  S-->>D: a session, and the sealed master key
  Note over D: opens the master key with the password,<br/>passkey or recovery key
  Note over D: derives the identity key,<br/>reads the lists' keys from its key records
  D->>S: a key for this session
  Note over S: keeps it with the session,<br/>can't open anything with it
  Note over D: keeps the master key sealed under that key,<br/>so the next start needs no prompt
```

**One key per list.** Every list has its own key, kept in the account’s key records under the
master key. Tasks and the list itself are encrypted with it, so sharing a list means handing over
exactly that key and nothing else.

**Every record is bound to its place.** A record is compressed, then encrypted with
XChaCha20-Poly1305. Its list, ID and key are authenticated along with it, so the server can’t move a
ciphertext to another record or list without it failing to decrypt.

```mermaid
flowchart TB
  json["Task as JSON"]:::plain --> deflate["Compressed<br/><small>deflate, fixed dictionary</small>"]:::plain
  deflate --> enc["Encrypted: XChaCha20-Poly1305<br/><small>with the list key</small>"]:::key
  aad -. "associated data" .-> enc
  subgraph aad["Checked with it, never stored in it"]
    direction LR
    a1["03"]:::plain ~~~ a2["space id"]:::plain ~~~ a3["record id"]:::plain ~~~ a4["key id"]:::plain
  end
  enc --> stored
  subgraph stored["What the server stores"]
    direction LR
    f1["03<br/><small>format</small>"]:::cipher ~~~ f2["nonce<br/><small>24 bytes</small>"]:::cipher ~~~ f3["ciphertext"]:::cipher ~~~ f4["tag<br/><small>16 bytes</small>"]:::cipher
  end
```

**Sharing goes from device to device.** To invite someone, the app seals the list key with the
sender’s secret key and the recipient’s two public keys: an X25519 one and a post-quantum one
(X-Wing: ML-KEM-768 with X25519). The server relays it but can’t open it, and neither can someone
who records it now and breaks X25519 later with a quantum computer.
Removing someone makes a new key version for the list. Who gets it is decided on the devices, not
by the server: only the people the list itself names (in records encrypted with its key), and
devices take new keys only from the list’s owner as they know them.

```mermaid
sequenceDiagram
  participant A as Alice's device
  participant S as Server
  participant B as Bob's device
  A->>S: Bob's public key?
  S-->>A: his public key (trusted on first use)
  Note over A: seals the list key with her secret key<br/>and Bob's two public keys
  A->>S: invitation
  Note over S: relays it, can't open it
  S->>B: invitation
  Note over B: opens it with his secret key,<br/>keeps the list key in his key records
```

**Someone who can only look holds the key too.** They need it to read the list, so what keeps them
from changing it is the server, which refuses their changes, and not the encryption. Making a member
someone who can only look makes no new key for that reason alone: they keep reading. A server that
works with them could let a change of theirs through, and the others' devices couldn't tell. To shut
someone out of what comes next, remove them: that makes a new key.

**A link that only reads.** A list's owner can make one link that opens the list read-only in any
browser, without an account. The part after the `#` is a secret the browser never sends: it opens
a small blob holding the list's keys, sealed on the owner's device. The server keeps the blob and a
hash of the rest of the link. Turning the link off deletes it and gives the list a new key, so
the old link reads nothing new. The page that opens the link is code the server delivers (like the
web app, below), so this keeps the list from someone with a copy of the database or the server's
logs, not from a server that changes that page.

```mermaid
sequenceDiagram
  participant O as Owner's device
  participant S as Server
  participant V as Browser with the link
  Note over O: makes a token and a secret,<br/>seals the list's keys with the secret
  O->>S: the token, the sealed blob
  Note over S: keeps the token's hash and the blob,<br/>never sees the secret
  V->>S: the token (the part after # stays in the browser)
  S-->>V: the blob and the list's ciphertexts
  Note over V: opens the blob with the secret,<br/>then the list, in memory only
```

**On the device too.** What a device keeps (its copy of the tasks and lists, attachment previews,
drafts, calendars) is sealed with that device's own storage key (XChaCha20-Poly1305 again), so a copy of its files
or a backup of them shows no content. The app still opens without the server: the storage key is on
the device, held by the Android Keystore in the Android app and by the system's keyring (where it has one) in the
desktop app (in local mode too, once the recovery key was shown: moved to another phone, the
recovery key opens it once). A browser has no such keystore, so there the key sits next to the data
([Known limits](crypto-details.md#known-limits)). Like Signal, this doesn't protect against malware
on an unlocked device.

```mermaid
flowchart TB
  keystore["Android Keystore<br/><small>or the desktop's keyring</small>"]:::way
  mk2(["Master key<br/><small>when the keystore can't help</small>"]):::key
  storage(["Storage key<br/><small>one per device and account</small>"]):::key
  keystore & mk2 --> storage
  storage --> local["What the device stores<br/><small>tasks, lists, previews, drafts</small>"]:::cipher
```

**What follows from it:**

- Nobody can reset someone’s way into their data. An admin can reset a _sign-in_ password, but the
  data then opens only with the recovery key, a passkey that unlocks or another unlocked device.
  Losing the password and the recovery key with none of those left loses the data.
- The server still sees metadata: email addresses, who shares which list, how many records there
  are, how big they are and when they change, and when reminders are due (not for what). Details
  in [What the server sees](crypto-details.md#what-the-server-sees).
- The server delivers the web app’s code, so people trust it not to change that code. The Android
  app is native and runs only the code its APK brings: only an app update, signed with the release
  key, changes it ([App code](crypto-details.md#app-code)).

## In detail

Each step (signing up, adding a device, saving a task, attaching a file, sharing, removing
someone, recovery, backups) with the key and call it uses, every key, format and parameter, what
each device stores and keeps readable, what the server sees, and the known limits:
[Encryption in detail](crypto-details.md).
