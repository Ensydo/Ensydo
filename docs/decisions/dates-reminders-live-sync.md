# Dates, reminders and live sync

- **Live sync with server-sent events,** in-process. Devices pull when told. No polling while the stream is up; while it's down or a sync failed, a backoff of 30 s → 60 s → 2 min; a catch-up sync on every (re)connect, on becoming visible and on `online`.
  **Why:** changes from one device should show on another within seconds. SSE is one GET through any proxy, no WebSocket upgrade; one server process makes an in-process feed enough. The stream already tells devices when to sync, and correctness comes from the catch-ups, not a timer (a timer on top of a working stream cost thousands of extra pulls a week for one user); 2 min is the most a page with a blocked stream may lag behind.
- **Dates are floating local times; reminders are offsets from the task's time.**
  **Why:** like TickTick: 9:00 stays 9:00 when travelling, and moving the date moves its reminders.
- **Clients upload the whole reminder schedule after each sync; the server only stores IDs and times.** Push payloads carry IDs; the service worker reads the title from IndexedDB. See also [The server learns less](the-server-learns-less-opaque-reminder-tokens-coarse-device.md).
  **Why:** keeps reminder content end-to-end encrypted, and needs no server-side understanding of dates. The cost: a reminder only reaches a device whose local data has the task.
- **New item fields are optional, no schema bump, no data dropped.**
  **Why:** adding optional fields needs no conversion code, and older records simply lack them.
- **At most once delivery; reminders over an hour late are dropped.**
  **Why:** a duplicate or very late reminder is worse than a missed one after downtime.
