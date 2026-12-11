# Reminders are uploaded 35 days ahead; the page starts over after a session ends; tag renames reach every task

- **The server's reminder schedule reaches 35 days ahead** (`REMINDER_HORIZON_DAYS` in core,
  as the Android app's snapshot): habits' times and an on-schedule repeat's occurrences (at most
  37 per task) for that long, the nearest 2000 reminders in all. **Why:** with 7 days, someone
  who gets reminders only by Web Push or email and didn't open the app for 8 days would silently
  lose every daily and habit reminder. The server can't work out occurrences (E2EE), so a longer
  absence still ends them, later; there is no "open the app" notice.
- **After a logout, deleting the account or a 401, the page reloads** (`App.restart`), on the
  web and in the apps; the login screen's note ("You're logged out", "Your account was deleted",
  "Your session expired") goes along in sessionStorage. A logout or deletion reloads only once
  the data here is deleted (a 401 meanwhile waits for it); a page started over for a 401 that
  gets another before it synced shows the login without reloading again. Going back to local
  mode (cancelMove) and a local profile's logout don't reload; `forget()` resets the per-session
  checks for them. **Why:** the push subscription, the device's entry and the wake registration
  are made once per page, and profiles and sharing would keep the last user's after a 401:
  logging in again without a reload left Web Push off and a new user's invitations failing until
  a restart. A reload clears every module's state, decrypted caches included, without listing them.
- **Renaming a tag compares names part by part** (split on `/`, each part by its key). **Why:** a
  key can be longer or shorter than its spelling (NFD accents, "İ"), and cutting the rest of a
  nested name at the key's length left stray accents or cut the slash.
- **Renaming or removing a tag reads the cold tasks first** (`loadCold`: those not read at start).
  **Why:** they aren't in the view, would keep the old tag, and it would come back.
