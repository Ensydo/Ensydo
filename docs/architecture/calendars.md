# External calendars

Part of [the architecture](../architecture.md).

Read-only calendar links (ICS) shown next to tasks. The Android and desktop apps fetch them
themselves; browsers through the server, which passes calendars through unencrypted without storing,
logging or reading them, and only for calendars the user agreed to
([why](../decisions/external-calendars.md)).

- **On the device** (T4DvURTL; `@ensydo/kernel/calendar-fetch`): the link's form, headers,
  redirects (at most 5), 20 s and 10 MB, and the server's error codes, over a transport per
  platform: the desktop app's main process (`apps/desktop/src/calendar.ts`, Node's fetch, behind
  `ensydoDesktop.fetchCalendar`). No private-address blocklist: a calendar
  on the user's network works. `#lib/calendar-direct.ts` picks the path (`fetchesDirectly`); a
  failure there is never retried through the server.
- **Consent in browsers:** the `calendar` record's synced `viaServer` (lww; missing is true). Added
  in a browser: true (after the warning); in an app: false. A browser doesn't fetch a calendar whose
  flag is false: the calendar's sidebar and Settings › Calendars list it with a note and **Show in
  browser** (`CalendarConsent.svelte`), which sets it. While a notifying calendar isn't loaded, the
  browser keeps no event reminders of its own (meta `eventReminders` is empty), so its upload
  doesn't replace the ones an app sent (that tab then fires none itself; push brings the app's).
  A new link set in an app clears the flag again; in a browser only an agreed calendar's link can
  be changed. Web builds from before the flag ignore it and still fetch through the server.

- **Server** (`crates/ensydo-server/src/calendar.rs`, `routes/calendar.rs`): `POST /api/calendar/fetch`
  `{ url, etag?, lastModified? }` → `{ status: 200 | 304, body, etag, lastModified }`, or
  `{ error, upstreamStatus }` with 400 (`invalid_url`, `blocked`) or 422 (`unreachable`,
  `timeout`, `too_large`, `too_many_redirects`, `upstream`), never 5xx (clients read that as our
  server being down). http(s) only, `webcal://` is https, credentials in the link become Basic
  auth. Loopback, private, link-local, CGNAT, multicast and reserved addresses (`outbound.rs`, shared with push endpoints) are refused, checked
  at connect time for every address a name resolves to (so DNS rebinding can't get round it), for
  each redirect (at most 5) and without pooled connections; `ENSYDO_CALENDAR_ALLOW_HOSTS` lets named LAN
  hosts through. At most 10 MB after decompression, 20 s, 4 at once and 600 an hour per user.
  Errors carry a code only; the URL and the body are never logged, and spans only have the path.
- **Parsing** (`crates/ensydo-kernel/src/calendar/mod.rs`, imported as `@ensydo/kernel/calendar` so ical.js loads
  only where calendars are shown): ical.js expands RRULE/RDATE/EXDATE and RECURRENCE-ID overrides
  in wall-clock time (09:00 stays 09:00 across DST). Zones from the file's VTIMEZONE, else IANA
  names through `Intl`, else Windows names (Outlook) through a table, else floating. Occurrences
  have a stable `key`, epoch ms (timed) or local dates (all-day, end exclusive), and a `joinUrl`
  found in the conference properties, URL, location or description (Meet, Zoom, Teams, Webex).
  At most 5,000 occurrences are kept, the earliest. An event's
  occurrences share its texts and details, in the kernel, in JS and on the way out of the worker
  (`calendar-pack.ts`), so none is shortened. A host zone's offsets are asked for at the ends of
  two-day spans and remembered (`host_zone.rs`): what's between two equal ones needs no question.
  The expansion of a file's rules and time zones, those questions included, shares one work limit
  (`MAX_WORK`), far above ordinary calendars. Past it, later events keep only the dates they list,
  and an event whose time would need a zone's offset that isn't known yet is left out: a time that
  is shown is always right.
- **Web** (`#lib/workspace/calendars.svelte.ts`): each shown calendar is fetched when added, when
  its link changes, every 1–2 hours while the app is visible (jittered per check; 15 minutes after
  a failure, 6 hours after the host's 429 or 403), and with Refresh (per calendar in Settings; all
  of them in the calendar's sidebar, phones' layers sheet too, with "Updated …" under them), with
  its ETag. A forced refresh asks for the whole file. A file that comes back unchanged (304, or
  the same `calendarContentHash`: DTSTAMP lines left out, as Google stamps them per request) isn't
  parsed or stored again; the time is kept in localStorage (`ensydo:calendar-checked`). The file is cached per device in Dexie's `calendars` table
  (deleted with the database at logout) and parsed for 30 days back to 400 ahead. **Today** and
  **Upcoming** show a **Schedule** above the tasks (`ScheduleBlock.svelte`): all-day events as chips,
  timed ones by time with a "now" line, Upcoming by day for a week; calendars with "In Today and
  Upcoming" off only show in the calendar view. An event opens its details in a popover (a
  sheet on phones): time, calendar, Join for a call link, location, the description as text, and
  **Make a task** (Inbox, the event's date and time, location and link in the description).
  **Settings › Calendars** adds a link (checked by fetching it once; named after the calendar's
  own name unless one is typed), and per calendar: colour, Show, In Today and Upcoming, Refresh,
  Remove (Undo). The Android and desktop apps use the same code with their own fetch.
- **What a user changes** (`crates/ensydo-kernel/src/repo/calendars.rs`: `add_calendar`,
  `update_calendar`, `show_calendars`; the web and the core's `calendar` Events both call them): the
  name (as typed, the feed's, the host), the place after the others and which calendars switch come
  from what's stored; several switch in one write. A calendar gone for good is left alone.
- **Rust core** (`crates/ensydo-core/src/screens/calendars.rs`, the native app's, behind
  `screens`): the same rules as the web's in the core. The shell only fetches: the core asks
  `{"effect":"calendar","op":"fetch",…}` (the link with `webcal://` as `https://`, other schemes
  failing as `invalid_url` without asking; the kept copy's ETag and Last-Modified unless forced)
  and the shell answers `fetched`, `fetchFailed` or, offline, `failed` (tried again a minute later,
  not kept as an error). The core decides when (as above) and tells `wakeAt` for the next due
  one. Files are kept sealed in the native store's `calendars` table (`StorageOp::Calendars`,
  `PutCalendar`, `TouchCalendar` for an unchanged one's time and validators, `RemoveCalendars`;
  `Clear` empties it), read once the records name a calendar, and parsed with the kernel's
  `parse_calendar` once per file, day and zone in the core's step, never on a screen read. Today's
  model has `events` (chips and rows, with facts the shell words, each row's `time` as
  `eventTime(e, today)` sees it, their `count` and `nextChangeAt`); Upcoming's has `events.days`,
  the week's days with events (each its `date`, `days` from today, chips and rows as Today's with
  `time` as `eventTime(e, day)` sees it, found in one pass over the week), their `count` and
  `nextChangeAt` (an event's end or midnight), also in its windowed head. A tick that only ends an
  event works out the events of Today and Upcoming again, not their tasks. The `calendars` screen
  has Settings' states (each calendar's short link, notify, notifyAllDay and how long ago it was
  fetched; the colour a new one gets; the form's `check`; the notify choices `notifyChoices`, each
  with its minutes said as a reminder's, and `allDayAt`); `refreshCalendars` is Refresh. The
  `alarms` screen carries the event reminders (`events`, `alarms::EventAlarm`):
  `calendars::event_alarms` runs the kernel's `event_reminders` (`eventReminders` as
  `storeReminders` calls it, the declined events left out) over what's parsed of the shown
  calendars that notify, 12 h back to `REMINDER_HORIZON_DAYS` ahead as the task reminders, each
  with its instant (an all-day one's 9:00 also as a floating wall-clock time), its title,
  calendar, location and start as a day fact from the reminder's day, which the shell words
  (`eventLine`). Until the kept files are read the alarms aren't published (while a shown calendar
  notifies), so a cold start doesn't arm past an event. A fetch or a change to a calendar's record
  works the alarms out again, so a calendar set to off, hidden or removed loses its alarms. A
  reminder carries at most 1,000 characters of the title and the location (`MAX_TEXT`), and an
  event keeps at most 100 alarms (`MAX_ALARMS`).
  `tryCalendar` checks a link the way Settings does, through the same `fetch` effect (with
  `id: ""` for a new one): `invalid_url` without asking, `offline`, a fetch's code, `other`
  (the shell failed otherwise) or `not_calendar` as the check's `error`; once it parses, the core writes the calendar (`create`:
  the link with `webcal://` as `https://`, `viaServer: false`, named as on the web, ordered last)
  or the new link, and the check is `done`. An answer after `forgetCalendarCheck` (the form
  closed) or a newer try writes nothing. The `calendar` feature's `update` (name, colour, hidden,
  inToday, notify, notifyAllDay; a value that's stored already isn't written), `remove` and `restore` (Undo)
  write the record. Checked against the web
  by `fixtures/calendars.fixture.json` (`apps/web/src/lib/rust-calendar-today-fixtures.test.ts`:
  Today's events and, per case, the event reminders `eventReminders` gives).
  The Android app carries the fetch out in `core/CalendarFetch.kt` (`calendar-fetch.ts`'
  limits, headers and codes on `HttpURLConnection`, gzip and deflate undone there) and sends `tick`
  at `wakeAt` only while it's on screen (no background work); Today and Upcoming draw their
  `events` under Schedule with the same rows (`screens/calendar/Schedule.kt`; Upcoming under each
  day's heading), tick at `nextChangeAt` and open an event's details sheet (`EventHold.kt`). The
  Schedule doesn't fold there yet: the web keeps `schedule:today` and `schedule:upcoming` in the
  folded keys, which the core has no view option for. Its Settings › Calendars
  (`screens/settings/CalendarsScreen.kt`) adds, changes (name, colour, Show, In Today,
  notifications from a stock M3 menu, all-day events, link), refreshes and removes (Undo)
  calendars, and below them sets the planning hours Plan mode looks within (`PlanHours.kt`, the
  settings record's `planHours` through the core's `settings` `update`). Event reminders fire through the task reminders' pipeline (`AlarmsModel` parses
  `events`, `EventNotices` shows them: the title, `eventLine`, the calendar's name; no Done or
  Snooze, a tap opens the app), so they fire with the app closed.
  The native app's calendar is the phone's Month, a core screen per month (`calendar_page.rs`,
  `{"screen":"calendar","month":"YYYY-MM"}`), swiped month to month; the shell only fits each
  day's chips into its row. Day, 3 days and Schedule (`calendar_days.rs`) carry a day's routines
  ring (`calendar_rings.rs`: the shown routines but Avoid ones, the screen's `routines`, and per
  day up to today their `routineDayState`s with how many are done and count); the shell draws it
  under the date or beside Schedule's heading, lists the routines in a stock M3 menu and checks
  one in with the routine's `checkin` (`day`, a chore today `ring`), the asks and toasts the
  routines' layer as on Today. Plan mode (`calendar_plan.rs`) is the web's phone one: each day
  from today carries its `plan` (minutes booked by timed items not marked free, the free
  stretches of 45 min or more within its planning hours, from the next half hour today, and
  `soon` for Schedule's first three days), the run its `planMovesAt` while To schedule is shown
  (the minute after the next half hour, a `tick` then, which works out only the runs of days;
  Plan off, the clock wakes nothing for it; the shell's ticks wait while the app is off screen);
  `{"screen":"calendarPlan"}` is To schedule (the shown lists' overdue tasks, then those without
  a date and not Someday, by priority then title, 200 at most, the count, and the core's today).
  The shell holds To schedule while Plan is on, its sheet open or a task waits, keeps the task
  picked and the free stretch tapped, and places with the `calendar` `move` event and `exact`
  (the minute as it is: a stretch's start, or the half hour tapped), a day's head for all day;
  TalkBack has each day's free stretches as its head's custom actions.
  Two fingers zoom Day's and 3 days' hours (`CalendarZoom.kt`, the web's `zoom.ts`): around the
  fingers, from all 24 hours on screen to 110 dp an hour, kept on the device with the view
  (SharedPreferences, as the web's localStorage: a view setting, not the account's; every
  calendar screen shows the same zoom); one finger still scrolls, and TalkBack has Zoom in and
  Zoom out on the hour labels.
- **Calendar view** (`/calendar`, `CalendarPage.svelte`; layout maths in `#lib/calendar-layout.ts`):
  a tool next to Tasks and Habits (the sidebar's head on desktop, the tool switcher on phones). Desktop:
  Day, Week or Month (remembered per device), the hours at 48 px each, scrolled to just before
  now; dated tasks (open and done) and every shown calendar's events, also those not "In Today and
  Upcoming". All-day events and tasks without a time go in the all-day row; timed blocks that
  overlap share the width (`placeBlocks`). A timed task is as long as its `duration`; without one it's
  a point, a thin chip at its time that books no time (it keeps 30 minutes of room in the layout). Beside it the **Unscheduled** tray: open tasks without a date (not Someday's), or the
  overdue ones. Tasks are dragged with the mouse: onto an hour (snapped to 15 minutes) for a date
  and time, onto the all-day row for a date only, onto a month day (keeping the time), back to the
  tray to drop the date; the bottom edge of a timed task changes its duration. A click opens the
  task in the side panel (or a sheet on phones), as on a board. Phones: Week or Month; the week
  strip or the month's days with a dot per calendar (and one for tasks), and below the picked
  day's agenda (Week: the next 7 days, empty ones left out). Events open in a popover (desktop) or
  the one event sheet (`EventSheet.svelte`, phones), shared with the Schedule.
