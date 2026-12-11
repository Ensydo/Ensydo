# Instant sync on Android: FCM in the Play build, UnifiedPush everywhere

- **The server wakes a sleeping app with a content-free push (`{"t":"wake"}`), and the app runs its background sync** (BackgroundWork, as for the 15-minute run). No IDs or content in it; the server only learns which sessions take wakes, and a push service only when a device was woken.
  **Why:** everything after the wake already existed (background run, snapshot, notices), so this is small, and the encryption model doesn't change.
- **Two build flavors with the same application ID:** `play` (FCM through Google Play services, else UnifiedPush) and `foss` (no Google code, UnifiedPush only) for F-Droid. The directly downloadable APKs (e.g. through Obtainium) are `play`, which falls back to UnifiedPush on phones without Play services (GrapheneOS without sandboxed Play).
  **Why:** Google Play's policies expect FCM for push. F-Droid rejects Firebase, and de-Googled phones have no FCM.
- **FCM only in the Play build; everything else stays without Google push.** The server sends FCM itself with the Firebase project's service-account key (`FCM_SERVICE_ACCOUNT`); the app uses FCM only when the server names the same project (`GET /api/push/wake`). Google sees when a phone is woken, never what changed.
  **Why:** FCM is the only push that needs no ongoing notification, no battery exemption and no extra app, and the only one Play is fine with. A foreground service holding our own connection was ruled out: it needs a permanent notification and Play's `specialUse` review plus the battery-exemption permission.
- **No relay for self-hosted servers:** a self-hosted server can't send FCM to the Play build without the project's key, so Play installs on other servers use UnifiedPush or the 15-minute sync.
- **UnifiedPush endpoints get plain Web Push** (VAPID, RFC 8291 encryption to the device's keys), the code reminders already used for browsers. The distributor (ntfy, NextPush, Sunup, ...) sees wake times only.
- **Urgency:** `normal` by default; `high` for a change by another user (a shared list: it may end in an activity notice) and for a new reminder due within 2 hours (so the phone arms it in time). Wakes per device are debounced: the first at once, then one trailing wake per 30 s.
  **Why:** Android lowers apps whose high-priority FCM messages rarely end in a notification.
- **Browsers get no wakes:** a service worker must show a notification for every push, so they keep syncing while a tab is open.
