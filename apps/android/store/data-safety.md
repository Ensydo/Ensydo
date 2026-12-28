# Google Play: data safety and app content

The answers for the Play Console's _Policy and programmes → App content_ pages, for
`com.ensydo.app` on https://app.ensydo.com. They follow what the app and the server do, as the
privacy page lists it (`privacy_*` in `apps/web/messages/en.json`, shown at
https://app.ensydo.com/privacy). When what the app sends changes, update this file and the form,
and `apps/ios/Ensydo/PrivacyInfo.xcprivacy` for iOS.

## The rule that shapes the answers

Play doesn't count data as _collected_ when it's sent **end-to-end encrypted** (unreadable by the
developer). So tasks, notes, lists, files, dates, tags, comments, routines and settings are **not
declared**: they leave the phone only encrypted.

Data **processed ephemerally** (only in memory, for the request) **must still be declared**, ticked
as ephemeral; Play doesn't show it on the listing. That's the calendar links: the server fetches a
calendar the user added by link, unencrypted, and passes it on without storing or logging it. Link
titles aren't declared: the Android app fetches them itself, without the server.

What the server can read and keeps is declared below.

## Data collection and security

- Does your app collect or share any of the required user data types? **Yes**
- Is all of the user data collected by your app encrypted in transit? **Yes** (HTTPS only)
- Which account creation methods does your app support? **Username and password**, **OAuth**
  (sign in with a login provider), _and_ the app can be used without an account.
- Account deletion URL: `https://ensydo.com/delete-account/`
- Can users request that some or all of their data is deleted without deleting their account?
  **No** (the data itself is deleted in the app, encrypted; only the account's own data is at
  stake, and that goes with the account)

## Data types

None of it is **shared** (given to third parties): the email provider, Firebase Cloud Messaging and
the self-hosted diagnostics store are service providers working for us, which Play doesn't count as
sharing.

| Category                 | Type                | Collected          | Optional? | Purposes                                         | Why                                                                                                                                                                                                                                         |
| ------------------------ | ------------------- | ------------------ | --------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Personal info            | Email address       | Yes                | Optional  | App functionality, Account management            | Sign-in, address confirmation, password resets, invitations, reminder emails                                                                                                                                                                |
| Personal info            | Name                | Yes                | Optional  | Account management                               | The name from a login provider, held until the app has encrypted it (only with provider sign-in)                                                                                                                                            |
| Personal info            | User IDs            | Yes                | Optional  | App functionality, Account management, Analytics | The account ID: sync, sharing (who's in which list), and on diagnostics                                                                                                                                                                     |
| Device or other IDs      | Device or other IDs | Yes                | Optional  | App functionality, Analytics                     | The Firebase push token that wakes the app to sync (no content, no IDs in the message); for usage statistics, only after a yes, a random ID of the device, never tied to the account                                                        |
| App activity             | App interactions    | Yes                | Optional  | Analytics                                        | Diagnostics: which screens open and how long things take, with the account ID, never task details. Usage statistics, only after a yes: which named features the device used on which day, under its random ID, without the account, 30 days |
| App info and performance | Crash logs          | Yes                | Optional  | Analytics                                        | Error reports: with diagnostics on, one the user agrees to send, or each with Always send crash reports on (off by default); without the account, with emails, IDs, links and quotes removed                                                |
| App info and performance | Diagnostics         | Yes                | Optional  | Analytics                                        | Timings and the app version, with diagnostics on                                                                                                                                                                                            |
| Calendar                 | Calendar events     | Yes, **ephemeral** | Optional  | App functionality                                | Calendars added by link: fetched by the server and passed on, not stored or logged                                                                                                                                                          |

**Everything is optional**: the app works fully on the phone without an account, and without one
nothing leaves the device (the privacy text: "Without an account, your tasks stay on your device"). Play
counts data as optional when users can use the app without providing it.

Diagnostics are **on by default** on app.ensydo.com (`TELEMETRY_DEFAULT`, `/api/instance` says
`"telemetry":"on"`) and can be turned off in _Settings › Privacy_. Play's form asks whether users
can choose: they can, so **Optional**.

Usage statistics are **off until the user says yes** on a device (asked once, after the first day;
_Settings › Privacy & security › Share anonymous usage statistics_), and only on a server with
`ENSYDO_USAGE_STATS` on. Always send crash reports is off by default. Both: **Optional**.

Not declared, and why:

- **Tasks, notes, files, photos, calendar entries, contacts in shared lists:** end-to-end
  encrypted.
- **Audio:** speaking a task uses Android's own speech recognizer; the app gets only the text, which
  is then encrypted like any task.
- **Scanned documents:** Google's document scanner (Play services) runs on the phone; the result is
  an attachment, encrypted.
- **IP address:** used for rate limits against password guessing and abuse, kept in memory or as a
  keyed hash for at most a day (database backups keep those hashes 30 days). Play has no IP address
  type; it isn't used for location.
- **Location, contacts, SMS, health, financial info, web history, installed apps:** never read.

## Security practices

- Data is encrypted in transit: **Yes**
- Users can request data deletion: **Yes** (in the app: _Settings › Privacy & security › Delete
  account_; and https://ensydo.com/delete-account)
- Committed to Play Families Policy: not applicable (not for children)
- Independent security review: **No**

## The other App content pages

- **Privacy policy:** `https://ensydo.com/privacy/`
- **App access:** _All or some functionality is restricted_: the app works without an account, but
  sync, sharing and sign-in need one, and sign-up is closed. Give the reviewers a demo account on
  app.ensydo.com (email + password, a few made-up lists), with the note: "Tap Sign in, enter the
  email and password. No 2-step verification."
- **Ads:** **No**, the app contains no ads.
- **Content rating** (IARC questionnaire): category _All other app types_ (utility/productivity).
  Violence, sexuality, language, controlled substances, gambling: **No**. Users can interact or
  exchange content: **Yes** (shared lists and comments, only with people a user invites). Shares the
  user's location: **No**. Buys digital goods: **No**. Expected rating: Everyone / PEGI 3 with the
  "Users Interact" note.
- **Target audience:** **18 and over** (keeps the app out of the Families programme; it isn't made
  for children).
- **News app:** No. **COVID-19 contact tracing:** No. **Government app:** No.
- **Financial features:** none. **Health:** none.
- **Data safety:** above.
- **Advertising ID:** the app doesn't use it (no ads, no analytics SDK). If the console asks because
  of a library, answer **No**; check the merged manifest has no `AD_ID` permission first.
- **Foreground service** (`FOREGROUND_SERVICE_DATA_SYNC`): only for builds of the Capacitor app that are
  still on a track; the native app has neither the permission nor such a service. _Network processing › Backing up,
  restoring_. Description as submitted: "The user turns on backups of their tasks into a
  folder they picked (Settings › Your data › Backup). The app then writes an encrypted backup file
  there when the user taps "Back up now" and automatically once a day while the app is in use.
  Writing the file can take a while for large accounts with attachments, so a foreground service
  with a progress notification keeps the app running until the file is complete, also when the user
  switches to another app. The service is only started while the app is open and stops as soon as
  the backup is written. Short backups finish before the notification is shown." Video: an
  emulator recording of Back up now → home → the progress notification → "Backup saved"
  (Yqy4CnKI). Play asks for this declaration with every
  release, the watch's too: declarations are per app.
- **Exact alarms** (`USE_EXACT_ALARM`): core functionality **Calendar** (yWgx24rV): the week view shows timed tasks next to
  the user's other calendars, and reminders must fire at the set time, offline too. If Play refuses
  it: drop `USE_EXACT_ALARM`, ask for `SCHEDULE_EXACT_ALARM` with a prompt (mockup first), inexact
  fallback.
