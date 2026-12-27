---
title: Apps
description: Connecting the web app, Android app, browser extension and CLI to your server.
---

All apps keep a full local copy and work offline; they sync when they reach your server.

| App                   | How it connects                                                                                                                                                                                                        |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Web app**           | Served at your address. Installable as an app over HTTPS.                                                                                                                                                              |
| **Android**           | Download from `https://ensydo.example.com/android` (your server passes on the official APK; `ENSYDO_ANDROID_RELEASES=off` to stop). Enter your server’s address on the login screen. Needs Android 8 or newer, 64-bit. |
| **Browser extension** | From the [`extension` release](https://github.com/Ensydo/Ensydo/releases/tag/extension). Enter your server’s address on its sign-in page.                                                                              |
| **CLI**               | `ensydo.mjs` from a [release](https://github.com/Ensydo/Ensydo/releases) (Node 24). `ensydo login https://ensydo.example.com <email>`, or pair an agent from Settings › External access.                               |

Instant sync on Android needs a UnifiedPush distributor (ntfy, NextPush, …) on the phone;
otherwise it syncs every 15 minutes. Reminders fire on time either way. There’s no separate build
without Google’s libraries yet: the APK is the same one as on Google Play, and it works on phones
without Google services.
