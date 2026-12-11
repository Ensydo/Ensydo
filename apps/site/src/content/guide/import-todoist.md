---
title: Import from Todoist
description: Bring your whole Todoist account over with your API token.
order: 13
---

Ensydo reads your Todoist account straight from Todoist and recreates your projects and tasks. Your
device talks to Todoist directly: the token you paste and what's read never go through Ensydo's
server, and the token isn't saved.

1. **Copy your API token.** In Todoist, open **Settings › Integrations › Developer** and copy the
   **API token**.
2. **Read your account in Ensydo.** **Settings › Import**, paste the token into the Todoist field and
   choose **Read from Todoist**. Ensydo shows how many lists and tasks it found.
3. **Decide about lists you already have.** If a project has the same name as one of your lists,
   choose for each: **Add to mine** puts its tasks into your list, **Keep both** makes a second list.
   Todoist's Inbox always goes into your Inbox.
4. **Import.** With an account, everything then syncs to your other devices like any other change.

> **Import once.** A second import adds every task again, even with **Add to mine**: Ensydo doesn't
> recognise tasks it imported before. To start over, delete the imported lists first.

## What comes over

| In Todoist                     | In Ensydo                                                       |
| ------------------------------ | --------------------------------------------------------------- |
| Projects                       | Lists                                                           |
| Projects with sub-projects     | Areas, the project's own tasks in a list of its name            |
| Board projects                 | Lists shown as a board                                          |
| Sections                       | Sections                                                        |
| Tasks and sub-tasks            | Tasks and subtasks, in Todoist's order                          |
| Descriptions                   | Descriptions                                                    |
| Labels                         | Tags                                                            |
| Priorities p1, p2, p3          | High, medium, low                                               |
| Dates, times                   | Dates and times                                                 |
| Recurring dates                | Repeats: daily, weekly on chosen days, monthly, yearly, every n |
| `every!` (after completion)    | Repeats counted from when it's done                             |
| Deadlines                      | Deadlines                                                       |
| Reminders before or at a time  | Reminders                                                       |
| Comments                       | Comments, with attached files as links to Todoist's copy        |
| Tasks completed this past year | Completed tasks                                                 |

**What doesn't:** archived projects, project comments, location reminders, durations, and who a
task is assigned to in a shared project. Completed tasks come over only if your Todoist plan has
the completed archive, and only from the last 12 months. Repeats Ensydo doesn't have (e.g. “every
2nd Tuesday”) come over without the repeat, with Todoist's wording in the task's description: set
those again after the import.

## If something goes wrong

- **“Todoist didn't accept this token”**: copy the token again; if you reset it in Todoist, the old
  one stops working.
- **“Couldn't read from Todoist”**: check your connection and try again. Nothing was imported yet.
- **The import stopped partway:** what was imported so far stays. Delete the lists it created, then
  import again, so nothing ends up twice.
