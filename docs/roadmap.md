# Roadmap

What isn't built yet, roughly in order of value. Which of these fit end-to-end encryption, and at
what cost: [e2ee-features.md](e2ee-features.md).

## Next

- **A push relay for self-hosted servers.** Only a server with the Firebase key can wake the Play
  build through FCM; self-hosted servers fall back to UnifiedPush or periodic sync
  ([apps/android/README.md](../apps/android/README.md)).
- **Read-only list members.** Today every member of a shared list can edit; only share links are
  view-only. A `viewer` role would be enforced by the server on pushes, as it already is for
  profile spaces. A viewer still holds the list key, so be honest that read-only is a policy, not
  cryptography.
- **Organisations and teams:** an org key wrapped for each member, list keys wrapped with the org
  key. Billing accounts already allow for teams, but nothing creates one. Admin-driven account
  recovery is a separate, big decision.
- **Calendar accounts with editing** (Google, Apple, Outlook). Calendars are read-only ICS links
  today. Two-way sync has to run on the client, so the server never reads events.
- **More notification channels** besides Web Push, email and the Android app (ntfy, Pushover, or a
  router such as Apprise). Messages stay content-free ("You have a reminder") unless the user
  explicitly allows titles in plain text for that channel.

## Later

- **Focus timer and statistics.** Focus sessions as encrypted records, stats computed on the
  device.
- **Email in:** a personal address whose mail becomes a task. The server seals the mail to the
  user's public key on arrival and discards the plaintext, so it sees each mail once. Needs SMTP
  receiving (MX, spam filtering, size limits) and a plain settings text about that.
- **Location reminders:** geofences on the phone from encrypted places. Not possible on the web.
- **An ICS feed of your tasks** for other calendar apps. The calendar service fetches the URL, so
  the feed could carry times only, not titles.
- **Task dependencies** (blocked by, links between tasks).
- **A native iOS app:** a first version runs in the simulator; its way to a release is
  [ios-roadmap.md](ios-roadmap.md). Until then iOS has the PWA, without a share target.

## Not planned

Unless someone asks for them: Eisenhower matrix, Gantt timeline, per-task time zones (times are
floating local time), hosted integrations such as Zapier or IFTTT (their servers would need to
read task content).
