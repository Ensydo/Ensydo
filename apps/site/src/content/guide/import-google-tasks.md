---
title: Import from Google Tasks
description: Bring your task lists over from Google Tasks with a Google Takeout export.
order: 12
---

Ensydo reads the Google Tasks export from Google Takeout and recreates your lists and tasks from it.
The file is read and encrypted on your device; it never goes to a server as it is.

1. **Export your tasks.** Open [takeout.google.com](https://takeout.google.com), choose **Deselect
   all**, tick **Tasks** and go on to **Create export**. Google emails you a link to a zip file
   when it's ready (usually within minutes); download it. On a phone, keep it as it is: there's no
   need to unzip it.
2. **Open the import in Ensydo.** **Settings › Import**, then **Choose Google Takeout…** under Google
   Tasks and pick the zip. Ensydo shows how many lists and tasks it found.
3. **Decide about lists you already have.** If a list in the export has the same name as one of
   yours, choose for each: **Add to mine** puts its tasks into your list, **Keep both** makes a
   second list. Lists without a clash are always new.
4. **Import.** With an account, everything then syncs to your other devices like any other change.

> **Import once.** A second import of the same export adds every task again, even with **Add to
> mine**: Ensydo doesn't recognise tasks it imported before. To start over, delete the imported lists
> first.

## What comes over

| In Google Tasks                     | In Ensydo                                 |
| ----------------------------------- | ----------------------------------------- |
| Lists                               | Lists                                     |
| Tasks and subtasks, in their order  | Tasks and subtasks, in that order         |
| Details                             | The task's description                    |
| Links (e.g. a task made from Gmail) | Links in the description                  |
| Dates                               | Dates                                     |
| Completed tasks                     | Completed tasks, with when they were done |

**What doesn't:** Google Takeout doesn't include times, repeats or starred tasks, so they can't come
over: check repeating tasks after the import. Deleted tasks, and completed tasks you cleared in
Google Tasks, are left out.

## If something goes wrong

- **“That doesn't look like a Google Tasks export”**: the file isn't the zip from Google Takeout, or
  Tasks wasn't ticked in it. Make a new export with only Tasks selected.
- **The import stopped partway:** what was imported so far stays. Delete the lists it created, then
  import again, so nothing ends up twice.
