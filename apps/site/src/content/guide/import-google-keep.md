---
title: Import from Google Keep
description: Bring your notes, checklists, labels and pictures over from Google Keep with a Google Takeout export.
order: 12.5
---

Ensydo reads the Google Keep export from Google Takeout and makes your notes from it. The file is
read and encrypted on your device; it never goes to a server as it is. Nothing changes in Google
Keep, and nothing you already have in Ensydo.

The import is in the web, desktop and Android apps, and not in the iPhone app yet. With an account,
what you import there syncs to your iPhone.

1. **Export your notes.** Open [takeout.google.com](https://takeout.google.com), choose **Deselect
   all**, tick **Keep** and go on to **Create export**, as a zip. Google emails you a link when it's
   ready; download the file and leave it as it is: there's no need to unzip it. If Google split a big
   export into several zips, download them all.
2. **Open the import in Ensydo.** **Settings › Import › Google Keep**, then **Choose…** and pick the
   zip, or all of them together. Ensydo shows what it found, and what stays out and why.
3. **Bring them in.** The notes are there at once; their pictures follow in the background. With an
   account, everything then syncs to your other devices like any other change. **Open the list** takes
   you to your notes.

Your notes are in a new list called **Google Keep**. The ones you had archived are in a list of their
own in the archive, **Google Keep archive**.

> **Importing again is fine.** A later export adds only the notes that are new since then. What's
> already here stays as it is, with your changes. A note you deleted here stays deleted as long as it's
> in the trash; once the trash no longer has it, an import brings it back.

## What comes over

| In Google Keep                 | In Ensydo                       |
| ------------------------------ | ------------------------------- |
| Notes                          | Notes                           |
| Checklists, with what's ticked | Tasks with a checklist          |
| Labels                         | Tags                            |
| Pinned notes                   | Pinned notes                    |
| Archived notes                 | Notes in an archived list       |
| Pictures, drawings, recordings | Attachments                     |
| Links added to a note          | Links at the end of the note    |
| When a note was made           | The start of the note's history |

**What doesn't:** colours, bold and headings (the text comes in plain), and who a note was shared
with. Google Takeout leaves out the time of reminders, so they can't come over: Ensydo names the
notes that had one. Notes in Keep's trash are left out too.

## If something goes wrong

- **“… has no notes from Google Keep in it”**: the file isn't the zip from Google Takeout, or Keep
  wasn't ticked in it. Make a new export with only Keep selected.
- **Some pictures didn't come in:** they're missing from the export, too large for the server, or
  there's no room left. If you had chosen only one of several zips, choose them all and import again:
  the missing pictures are added to the notes.
- **The import stopped partway,** or the app was closed during it: what was imported so far stays, and
  the import page says that it didn't finish. Import the same file again and the rest comes in.
