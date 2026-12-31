# The app's lock covers the screen, not the key

Settings › Privacy & security › Lock Ensydo (3etOF200), off by default, on the native Android app: the app asks for the phone's owner (fingerprint, face or the phone's own PIN) before it shows anything, and again once it was left for the time chosen (at once up to an hour).

- **It covers the screen and touches no key.** The key stays in the Android Keystore as without the lock; sync, reminders, backups, the widget and the watch go on while it's locked.
  **Why:** it's for somebody who holds the unlocked phone. A key that needs the owner each time would stop reminders and sync while locked, and Android throws such a key away when a fingerprint is added or the screen lock removed: that would lock people out of their own tasks. The setting's text promises only what holds: whoever knows the phone's PIN, or whose fingerprint or face is on it, gets in too.
- **Asked is the phone, never a PIN of Ensydo's own.** The phone's PIN always works beside the fingerprint, a broken or busy sensor leads to it, and a phone whose screen lock was removed opens the app (Settings says that the lock is paused).
  **Why:** nobody can forget it, and there's nothing of ours to guess or to reset.
- **"Unlocked" is known only in the process's memory:** a new process and a restarted phone ask, however long the time chosen is. A setting that can't be read asks too.
- **The app counts as left once Android has stopped it:** coming straight back while it is still leaving the screen doesn't ask.
- **Turning it off, a longer time and showing tasks in notifications ask first;** making it stricter doesn't.
- **Notifications and the widget show no titles while the lock is on,** unless "Show tasks in notifications and the widget" is on. Without titles a reminder offers Snooze, not Done.
  **Why:** a lock that leaves the titles in the notifications hides little, and nobody should tick off a task they can't see.
- **The recent apps show no picture of the app.** Android 13 has a switch for that alone; before it, screenshots are blocked as well, and Settings says so there.
- **Known gap: 5 minutes for a way back from the camera or a file picker.** Started from the app for a result, they get 5 minutes to return without asking, whatever the time chosen is, once; it ends when the screen goes off (Android 14 on may tell a paused app of that late), the process ends or a notification or link opens the app. Whoever takes the phone while the camera or picker is open can get into the app that way. Opening a file or link elsewhere, sharing, and the browser's log-in get no such time.
  **Why:** asked after every photo, people turn the lock off; and a photo comes back to the task it was taken for.
- **Not on the iPhone:** iOS 18 and later lock any app with Face ID (hold its icon › Require Face ID), and hide its notifications then; Settings there says how.
  **Why:** the system's lock covers more than an app can, such as search and Siri, and a second one would ask twice.
- **Not on the web or desktop:** a browser tab has no such prompt that works offline for everyone, and computers lock themselves; the keys there are kept as [Local mode](local-mode-the-web-and-android-app-without-an-account-or.md) says.
