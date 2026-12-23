---
title: Backup, export and restore
description: Encrypted backups to a file or folder, exports to JSON and CSV, and bringing it all back on a new device or server.
order: 9
---

Your tasks live on your devices, and with sync on the server too. A **backup** is a copy you
keep yourself, for a lost phone or a fresh start. An **export** is your data in a file other
programs can read. Both are in **Settings › Backup & export**.

## Backups

A backup is one encrypted file, `ensydo-backup-<date>.zip`. Only your **recovery key** opens it
(see [Sync and encryption](/guide/sync/)), so it's safe to keep it in a cloud folder.

- **On a phone (Android):** choose a folder once with **Choose folder**. Once a day the app saves a
  new backup into it and keeps the last two. Pick a folder that syncs to Drive, Nextcloud or
  Syncthing, and your backups are safe even if the phone is lost. **Back up now** makes one at
  once.
- **On the desktop app:** backups go to `Documents/Ensydo backups` (or a folder you choose), once a
  day, and it keeps one for each of the last 7 days and the last 4 weeks.
- Both only delete old backups they made themselves for the same account. Others in the folder stay
  until you delete them, for example those from another device, an older version of the app or before a reinstall.
- **In the browser:** **Download** next to **Encrypted backup file** saves one whenever you like.
  The browser doesn't make them by itself.

**Include attachments** decides whether your files go into the backup too. Without them it's
smaller, but a restore brings tasks back without their files.

Using Ensydo without an account? Then your tasks are only on your device, and a backup is your
safety net: **Turn on backups** sets one up, with the recovery key it needs. Until you do, the app
reminds you now and then.

## Exports

Exports aren't encrypted: they're for reading your data elsewhere, or keeping a plain copy.

- **Everything:** **Export** in Settings › Backup & export saves all your data as one JSON file: lists
  and areas, sections, tasks with subtasks, notes, dates, repeats, reminders, tags, checklists,
  comments, done and deleted tasks, and routines with their check-ins. Attachments are listed, but
  the files themselves aren't in it. The file is made on your device; nothing is sent anywhere.
- **One list:** in the list's menu, **Copy & export** has **Export as JSON** and **Export as CSV**.
  The CSV has a row per task and opens in Excel, Numbers or LibreOffice.

Settings aren't part of an export, and an export can't be read back into Ensydo: to restore, use a
backup.

## Restoring

- **On a new device or a new account:** while you set up, choose **Restore from backup** instead of
  starting empty, pick the file and type its recovery key.
- **Without an account:** **Restore from backup** on the start screen sets the backup's tasks up on
  this device.
- **Into the account you use:** **Restore from backup** in Settings › Backup & export adds what's in the
  backup to your data. Nothing is replaced: where something changed since the backup, the newer
  change wins.

A backup opens only with the recovery key it was made with. Made a new recovery key? Older
backups still need the old one, so keep it with them.

## What the service keeps

The server only ever holds your data encrypted. On Ensydo's own service it's backed up daily, and
those backups are kept for 30 days. They're there for when the server fails, not to bring back a
task you deleted; for that, keep your own backup.

When you delete your account, the server deletes your data, and your tasks are gone from its
backups within about 30 days ([Delete your account](/delete-account/)).

## Moving to your own server, or back

Your data isn't tied to one server. To move between Ensydo's service and a server of your own, in
either direction:

1. Make a backup on a device that has everything (**Download** in the browser, or **Back up now**).
2. Sign in on the other server (**Self-hosting? Use another server** on the sign-in screen), with a
   new account.
3. Choose **Restore from backup** while you set it up.

Running your own server? Back up its database and keep its data key safe, as the
[quick start](/docs/self-hosting/quick-start/) and [upgrading](/docs/self-hosting/upgrading/) pages
of the docs describe.
