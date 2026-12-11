---
title: Import from TickTick
description: Bring your lists and tasks over from TickTick in a few minutes.
order: 11
---

Ensydo reads TickTick's backup file and recreates your lists and tasks from it. The file is read and
encrypted on your device; it never goes to a server as it is.

1. **Make a backup in TickTick.** In TickTick's web app (ticktick.com), open **Settings › Account**
   and choose **Generate backup**. You get a CSV file.
2. **Open the import in Ensydo.** **Settings › Import**, then **Choose TickTick backup…** and pick the
   file. Ensydo shows how many lists and tasks it found.
3. **Decide about lists you already have.** If a list in the backup has the same name as one of
   yours, choose for each: **Add to mine** puts the backup's tasks into your list, **Keep both** makes
   a second list. Lists without a clash are always new.
4. **Import.** With an account, everything then syncs to your other devices like any other change.

> **Import once.** A second import of the same backup adds every task again, even with **Add to
> mine**: Ensydo doesn't recognise tasks it imported before. To start over, delete the imported lists
> first.

## What comes over

| In TickTick                   | In Ensydo                                                       |
| ----------------------------- | --------------------------------------------------------------- |
| Lists                         | Lists                                                           |
| Folders                       | Areas, holding the folder's lists                               |
| Kanban columns                | Sections                                                        |
| Tasks and subtasks            | Tasks and subtasks                                              |
| Checklists                    | Checklists, with what's ticked                                  |
| Notes (TickTick's note items) | Notes                                                           |
| Dates, times, time zones      | Dates and times                                                 |
| Reminders                     | Reminders                                                       |
| Repeats                       | Repeats: daily, weekly on chosen days, monthly, yearly, every n |
| Priorities                    | Priorities (low, medium, high)                                  |
| Tags                          | Tags                                                            |
| Pinned tasks                  | Pinned tasks                                                    |
| Completed tasks               | Completed tasks                                                 |
| Won't Do                      | Won’t do, not counted as done                                   |

**What doesn't:** attachments, comments, routines and focus records aren't in TickTick's backup file,
so they can't come over. Repeats TickTick describes in ways Ensydo doesn't have (e.g. “the second
Tuesday”) come over as the plain frequency: check those after the import.

## If something goes wrong

- **“That doesn't look like a TickTick backup”**: the file isn't the CSV from Generate backup, or it
  was opened and saved again by a spreadsheet app. Download a fresh one.
- **The import stopped partway:** what was imported so far stays. Delete the lists it created, then
  import again, so nothing ends up twice.
