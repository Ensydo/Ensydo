---
title: Import calendar tasks (.ics)
description: Bring tasks over from Nextcloud Tasks, Tasks.org, Thunderbird or any CalDAV app.
order: 14
---

Apps that keep tasks in a calendar (Nextcloud Tasks, Tasks.org, Thunderbird, anything synced over
CalDAV or DAVx⁵) can export them as an iCalendar file (`.ics`). Ensydo reads those
files and makes one list from each. The files are read and encrypted on your device; they never go
to a server as they are.

1. **Export the task list.**
   - **Nextcloud:** in the Calendar app, open the task list's **⋯** menu and choose **Export**
     (or **Download** in the Tasks app's list menu).
   - **Thunderbird:** right-click the task calendar, **Export…**, and save it as an iCalendar file.
   - **Other apps:** look for “Export calendar” or “Export as .ics”. Exporting through your CalDAV
     server's web page works too.
2. **Open the import in Ensydo.** **Settings › Import**, then **Choose .ics files…** and pick one or
   more files. Ensydo shows how many lists and tasks it found. A file that isn't a calendar, or has
   only events, is named in a message; the other files are still read.
3. **Decide about lists you already have.** A file becomes a list named like the calendar (or the
   file). If you already have a list with that name, choose **Add to mine** or **Keep both**.
4. **Import.** With an account, everything then syncs to your other devices like any other change.

> **Import once.** A second import of the same file adds every task again: Ensydo doesn't recognise
> tasks it imported before. To start over, delete the imported lists first.

## What comes over

| In the .ics file         | In Ensydo                                                                                          |
| ------------------------ | -------------------------------------------------------------------------------------------------- |
| The calendar (task list) | A list                                                                                             |
| Tasks and subtasks       | Tasks and subtasks                                                                                 |
| Title and description    | Title and description (with the task's link and location)                                          |
| Start date               | Start date                                                                                         |
| Due date                 | Deadline                                                                                           |
| Time zones               | Times in your device's time zone                                                                   |
| Reminders                | Reminders before the start or before the deadline                                                  |
| Repeats                  | Repeats: daily, weekly on chosen days, monthly, yearly, every n, a number of times or until a date |
| Priority (1–9)           | High (1–4), medium (5), low (6–9)                                                                  |
| Categories               | Tags                                                                                               |
| Completed                | Completed                                                                                          |
| Cancelled                | Won’t do, not counted as done                                                                      |
| Manual order (Nextcloud) | The same order                                                                                     |

**What doesn't:** events (only tasks are read), attachments and per-task colours. A repeating task
with only a due date starts on that date, as Ensydo's repeats move the start date. Repeats Ensydo
doesn't have (e.g. “the second Thursday”) come over as the plain frequency, with the original rule
in the description: check those after the import.

## If something goes wrong

- **“… isn't an iCalendar file”**: the file isn't an `.ics` export, or it was cut short. Export it
  again.
- **“… has no tasks, only events”**: you exported a calendar of events. Export the task list
  instead (in Nextcloud, tasks and events can live in different calendars).
- **The import stopped partway:** what was imported so far stays. Delete the lists it created, then
  import again, so nothing ends up twice.
