---
title: Sync and encryption
description: What syncs, what the server can and can't see, your password and recovery key, new devices, and using Ensydo on one device only.
order: 8
---

Ensydo works on one device without an account. Turn on sync and your tasks are on all your
devices, **end-to-end encrypted**: they're locked on your device before they leave it, and only
your devices can unlock them. Not even the server's admin can read them.

## On one device, or on all of them

When you first open Ensydo you choose **Sync my devices** or **Just this device**.

- **Just this device:** no account, no server. Everything stays on this device, every feature
  works, and nothing is sent anywhere. Keep a [backup](/guide/backup/), because if the device is
  lost, so are your tasks.
- **Start syncing** (in Settings, or **Start syncing (create an account)** in the menu) creates an
  account and takes along everything you already have. Nothing is lost on the way: the device
  switches over to the account only once all of it is safely on the server.

Signing in with an account that already has tasks? Ensydo asks what to do with the ones on this
device: **Add them to my account**, keep using this device on its own, or delete them.

Sync is the paid part of Ensydo's own service ([pricing](/#pricing)), and free on a server of your
own.

## What syncs, what stays on the device

- **Syncs:** tasks, lists, sections, notes, checklists, dates, reminders, tags, comments, history,
  routines, files and their names, settings, saved filters, templates, calendar links, and your
  profile name and picture.
- **Stays on this device:** how the app looks here (theme, text size, density, sidebar and list
  width; Settings marks them as on this device), drafts, and the previews of your files.
- **Files** are stored on the server, encrypted, and a device downloads one when you open it.

## What the server can and can't see

**It can't read** anything you write: titles, notes, comments, list names, tags, file names or the
files themselves, routines, who is assigned what. It never gets your password or your recovery
key.

**It does know** what it needs to run your account:

- your email address, how you sign in, your devices and your IP address;
- who is in which shared list and group, and their roles;
- how many encrypted items and files each list has, how big they are, and when files were added;
- which entries are in the trash and since when, so it can delete them after 30 days;
- when reminders are due, but not for which task;
- diagnostics (how long things take, errors; never what you wrote), unless you turn off **Send
  diagnostics** in Settings › Privacy & security.

Two optional features pass through the server unencrypted, and the app says so where you turn them
on: calendar feeds you subscribe to, and **Titles for links**.

The [encryption page](/docs/encryption/) of the docs explains how it works, in technical detail.

## Your password unlocks your tasks

Your password does two things: it signs you in, and it unlocks your tasks. Your device turns it
into two keys and sends only the one for signing in, so the server never learns the one that
unlocks. Choose a strong password and keep it in a password manager.

A new device unlocks with any of these:

- your **password**, as you sign in;
- a **passkey**, if it can unlock (**Unlock with a passkey**; otherwise it only signs you in);
- **Unlock with another device**: see below;
- your **recovery key**.

Once unlocked, a device stays unlocked until you log out. Logging out deletes your tasks from that
device (they stay in your account).

## The recovery key

When you set up sync, Ensydo shows your **recovery key**: 32 letters and digits. Copy it, download
it, put it in your password manager, or choose **Save as PDF** for one page to print and keep
somewhere safe. The PDF is made on your device, nothing is sent.

If you forget your password, the recovery key is the only way back in. Ensydo asks now and then
whether you still have it, and you can check it or make a new one in **Settings › Privacy &
security**.

**If you lose both your password and your recovery key**, and no passkey or other device can
unlock any more, your tasks can't be recovered, by anyone. The server only holds them locked, and no
spare key exists anywhere. What you can do is **Delete my data and start over**: you keep your account,
email address and plan, empty. Lists you share stay with the other members, who can invite you
again. That's why the recovery key matters: keep it where you'd keep a passport.

## A new phone or computer

Sign in on the new device. If your password unlocks, you're done. Otherwise, choose **Unlock with
another device**: the new device shows a QR code and a link.

1. On a phone where Ensydo is unlocked, point the camera at the code. On a computer, copy the link
   and open it where Ensydo is unlocked.
2. That device asks **Unlock another device?**. Choose **Unlock it**.

The code works for 10 minutes. The unlocked device passes on the key over an encrypted link; the
server only relays it.
