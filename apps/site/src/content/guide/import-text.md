---
title: Import pasted text or Markdown
description: Turn a list from Notes, Notion, Obsidian or an email into tasks.
order: 15
---

Any list you can copy can become tasks: a note from Apple Notes, a page from Notion or Obsidian, the
to-dos in an email, Things' or Reminders' "copy as text". The text is read and encrypted on your
device; it never goes to a server as it is.

1. **Copy the list** in the other app.
2. **Paste it in Ensydo.** **Settings › Import**, then paste into the **Text or Markdown** field. A
   preview shows the tasks, which ones become subtasks and the sections.
3. **Pick where it goes.** **Add to** a list you have, or a **New list** (name it, or it's named after
   the text's title heading).
4. **Add the tasks.** With an account, they then sync to your other devices like any other change.

## How the text is read

| In the text                                     | In Ensydo                                       |
| ----------------------------------------------- | ----------------------------------------------- |
| Each line                                       | A task                                          |
| Indented lines, nested list items               | Subtasks of the line above                      |
| `- [ ]`, `☐`                                    | An open task                                    |
| `- [x]`, `☑`, `✓`, `✅`                         | A completed task                                |
| `## Heading`                                    | A section                                       |
| A single `# Title` on top of `##` headings      | The new list's name                             |
| Bullets (`-`, `*`, `•`), numbers (`1.`), quotes | Left out                                        |
| Blank lines, `---`                              | Skipped                                         |
| `tomorrow 3pm`, `every monday`, `#tag`, `!high` | Dates, repeats, tags, priority, as in quick add |

Adding to a list you have puts the tasks after its own; a section with the same name as one of
the list's is used, the others are added.

> **Paste once.** Adding the same text twice adds every task again.
