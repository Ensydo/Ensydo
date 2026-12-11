---
title: Scripts and agents
description: Using the Ensydo CLI from scripts and agents, safely and in parallel.
---

## Output and errors

Add `--json` for output a script can parse. It has the text as it was written. DEL and C1 control
characters appear as `\u` escapes, which parse the same.

A command checks all its IDs and flags before it changes anything. A failed command (exit 1)
changed nothing. Errors are one line. `ENSYDO_DEBUG=1` adds the stack trace.

If the change was saved here but the sync after it failed, the command exits 0 and prints
`ensydo: Saved here, not synced yet …` on stderr. The next command sends it, so don't repeat the
command.

## Parallel sessions

Commands wait for each other, one at a time per `ENSYDO_HOME`. Parallel agent sessions can share
one account.

## Dates and repeats

`--start`, `--due` and `--deadline` take `YYYY-MM-DD[ HH:MM]`, `today`, `tomorrow`, or anything the
app's date field reads: "tomorrow 5pm", "next friday", "fri 15:00", "in 3 days", "dec 24".
`none` clears the date.

`--repeat` takes `daily`, `weekly`, `monthly`, `yearly`, `every <n> days|weeks|months|years`,
`monthly on the last day`, or the app's phrases: "every weekday", "every mon, thu". A time belongs
in `--start`, not in `--repeat`.

The words are English. With `ENSYDO_LANG=de` (or a `LANG` starting with `de`), German ones work
too: "morgen 9 Uhr", "jeden Montag", "alle 2 Wochen".

`ensydo show` prints the whole rule: days, after completion, paused, how many times are left, and
until.

## Search

Find tasks by text:

```sh
ensydo ls --search "invoice"
```

It searches titles, descriptions, checklists, file names, tags and comments. With `--all` the done tasks are
included too.

## Areas and lists

Every list is in an area (Personal, Work, …). An area holds lists and no tasks, as in the app.

- `ensydo lists` groups the lists by area. Headings appear once there is more than one area.
- `ensydo lists --area Work` and `ensydo ls --area Work` show one area.
- `ensydo area add Work` makes an area. `ensydo list add Q4 --area Work` puts a new list in it. In
  a shared area, the new list is shared with its members.
- `ensydo share`, `unshare` and `owner` also take an area. Its lists come along.

`--list` never names an area, so a list and an area of the same name aren't ambiguous. Where two
lists share a name, tell them apart with `--list "Work › Plans"`, `Work/Plans`, or
`--list Plans --area Work`. `ensydo add … --area Work` alone uses the area's first list.

## Files

`ensydo file` doesn't replace an existing file without `--force`.

## Logout and login

`ensydo logout` deletes the local data, the recovery key file included. It doesn't do that while
changes made here haven't reached the server. It syncs once, and if some changes are still here
(the server is down, or a list's owner's plan doesn't sync), it stops with
`N changes not synced yet …`. `--force` drops them.

`ensydo login` as another account or on another server runs the same check. It then deletes the
previous account's local data and recovery key file. For the same account, the changes stay and go
out with the next sync.

## Terminal safety

Text that others wrote can't steer your terminal. This covers titles, names, comments and the list
name of an invitation. Control characters are printed as `�`. Line breaks in a title, name, tag or
file name are printed as `↵`, so text can't make rows of its own in `ls`.
