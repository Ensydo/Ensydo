# A card for my own changes on another device

When the user changes a task on one device, their other devices that are open show a card saying
so: the same card as others' activity (ActivityCard), with the device's icon instead of an avatar,
the device by kind ("Your phone", "Firefox on Windows"), a line per task with what changed (old →
new, in the Activity history's words), and a tap opens the task. Changes a few seconds apart
(while the card shows) fold into it, its time starting over; never a second card. In the app
only, never a system notification. A synced setting in Settings › Notifications, on by default
(`notifyOwnDevices`).

**Why:** seeing right away that an edit made elsewhere arrived, and what it was. Device names are
generic until devices can be named.

- **Who wrote it is in the data already.** Every value's HLC timestamp ends in the ID of the
  device that wrote it, and each device writes a `device` record into the personal space (device
  ID and kind), which only the user's own devices can write to. A pulled value stamped by one of
  those devices, not this one, is the user's own from elsewhere (core's `ownEditsFrom`, from the
  engine's `Received` before/after); other members' and agents' edits aren't (agents have their
  own users). The server learns nothing new beyond one opaque record per device.
  The CLI writes no such record, so its edits show no card: one per command would only be noise.
- **Live only:** a value stamped more than 2 minutes before it arrives isn't told, so a device
  that catches up after a while stays silent.
- **Meaningful edits only:** title, description, dates, reminders, repeat, priority, tags,
  section, assignee, done/reopened, trash/restore, new, moved, the user's own new comments. Not
  reorders, pins, snoozes, checklists or list settings.
- Telemetry: one span per card (`own edit card`) with counts, field names, device kind and delay;
  never titles, lists or values.
