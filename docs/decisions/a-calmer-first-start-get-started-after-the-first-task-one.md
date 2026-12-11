# A calmer first start: Get started after the first task, one step at a time

> **Superseded in part** by [The new user guide](2026-11-29-the-new-user-guide.md): a new account's empty Inbox is the guide's (how adding works, three examples), and Get started appears only once the guide is over.

We assume people never open Settings, so every first-run offer has to be found without it, and a
new account must not be asked for six things at once (a backup banner, a checklist of paragraphs
with two buttons each, "No tasks yet", New task, a tip line, the + bar).

- **The empty Inbox asks for one thing:** "What's up next?" and, on phones, one line saying where
  the + is, in words ("Tap + to add a task or note."; no arrow, no drag hint before any task
  exists); on desktop one New task button (T), the only add action in the empty state. Titles of
  empty views have no full stop unless a question. No checklist and no tip line in empty views
  (tips come when due).
- **Get started holds every first-run offer** (`lib/get-started.ts`) and begins with the first
  task. Order: first task, the tour, the phone (account; done by itself in the app or with the app
  installed), reminders, a date (done once any task has a start date; its button opens the newest
  undated task), the extension (account, desktop), backups (local mode), import (named generically,
  opens Settings › Import). Steps tick themselves when done (from the encrypted device records,
  the task count, the tour, the notification and backup state); Skip keeps a step visible. Done
  and skipped are synced settings; a device records nothing until it has synced once, so a new
  phone can't overwrite the account's answers with empty ones (last-write-wins on the whole
  `started` value). Steps done by themselves before the first task (notifications already allowed)
  are neither shown nor counted (`shownSteps`): the count is of what was done here.
- **Only atop the Inbox and Today**, as a card with the next step and its buttons; acting on it
  shows the next one right away; ⌃ folds it into a row until the next start. Other lists, task
  views and the tour's own list have nothing; the account menu's Get started shows it again,
  opened, atop the Inbox. Hiding is in its ⋯ menu, with an Undo toast saying where it went. See
  also [Get started: the tour first](get-started-the-tour-first-atop-the-inbox-and-today-only.md).
- **Backups (local mode) are a step, not a banner:** Later holds their card back until 3 more
  tasks; a safety net puts them first once after two weeks (`ensydo:local-since`) or 30 tasks. The
  web download and the Android folder share the step.
- **The showcase is the Tour** ("Rundgang") in what users read: its list, filter, tag (`tour`;
  `showcase` filters still count as its own) and buttons. Code names stay `showcase`.
- **Tips** are seen only after Got it, the fast way being used, or a card's Try it. A tap elsewhere
  snoozes one (back on a later start, at most twice). The switch for tips is in Help & tips (the
  account menu), not in the bubble. Not on a device's first start, at most one a day. **Why:** a
  tip that counts as seen the moment it shows is lost for good to a stray tap.
- **Offer banners** (the Android app, a passkey; `lib/offers.ts`): at most one per start; the flag
  is set when answered, not when shown; ✕ means "not now" (a note says where it still is), and
  after two ✕ it no longer shows as a banner. Kept per device.

## The first screen without an account

The app icon, "Ensydo", one line ("Clear your head. Ensydo keeps the list."), Get started, Log in
or sign up, Restore from backup. **Why:** the line says what the app is for, before any fact
about encryption.

- **Entrance, once per cold start, never with reduced motion** (`AuthFrame`, `StartMark`): the
  icon settles from 16 px above (scale 0.92 → 1, 520 ms, the sheet curve), its tick draws from
  380 ms over 280 ms, the name and the line rise at 520 and 590 ms, the buttons fade in at 700 ms;
  under 1 s. Reduced motion: everything is there, tick drawn. The tick path and its draw line are
  shared with the done checkbox (`lib/ensydo-tick.ts`).
- **Buttons in the app's material:** the primary has the phone bar + button's coral gradient, top
  highlight and soft shadow; the secondary is a filled surface with a faint rim, no border. No glow
  or backdrop: the page stays the plain background.
