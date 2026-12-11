# Duplicates, templates, a default reminder and Reschedule (from Todoist)

- **Duplicating a task copies it with its subtasks right below it, open and unpinned, without
  comments.** Files come along when the server can copy them (online); offline the copy is
  made without them, with a note. **Duplicating a list** copies its look, sections and open
  tasks (not completed ones, comments, files or assignees) right below it, named "… (copy)".
  **Why:** Todoist has both; a duplicate is for starting the same thing again, not an archive.
- **A template is a record of its own in the personal space, not a hidden list.** Its tasks
  live inside the record, so Today, search, filters, counts and reminders never see them, and
  nothing that walks lists needs to know about templates. Dates are stored as they were on the
  day it was saved (`base`) and move by the days between that and the day it's used.
  Sublists aren't part of a template or a duplicate. **Why:** a hidden list would have needed
  an exception in every place that collects tasks from lists, and one missed would fire a
  template's reminders.
- **The default reminder is written into the task when it gets a time** (off by default,
  Settings → Notifications), not worked out when reminders are scheduled. It shows in the date
  menu like any reminder and can be removed per task. Only timed tasks get it, as in Todoist.
  **Why:** a reminder computed at send time couldn't be taken off one task without a "no
  reminder" flag, and would change old tasks when the setting changes.
- **Reschedule (Today) moves start dates and deadlines that are before today to one day**,
  keeping their times; dates that aren't overdue stay. Today shows how many tasks that is
  above its tasks. **Why:** Todoist's "Reschedule overdue"; here a past start date carries
  over into Today rather than being overdue, but it's still what piles up.
