# Typed links get their page's title: on the device on Android, through the server on the web only when switched on

Of the three ways (only on the device, where browsers mostly can't because of CORS; always through
the server's pass-through, like calendars; or both by platform), it's both by platform:

- **Android reads pages itself** (native HTTP), always on: private, nobody else sees the link.
- **The web asks the server only with Titles for links on** (Settings › Privacy, synced, off by
  default), with the calendars' warning wording. The server returns only the title and stores and
  logs nothing.
  **Why:** a link can say a lot about a task, and the server must not see content by default; the
  user may trade that for titles knowingly.
- **Only what's being written:** links in a new task (title and description) and links new in an
  open description editor. Existing tasks, links written as Markdown and links to tasks are never
  changed.
- **SSRF:** the pass-through refuses loopback/private/link-local and other reserved addresses
  after DNS resolution and for every redirect, with no local-network exception (unlike calendars'
  `ENSYDO_CALENDAR_ALLOW_HOSTS`). **Why:** a title is never worth reaching into the server's own
  network.
