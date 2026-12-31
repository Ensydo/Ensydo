# Google Keep's notes come into lists of their own

- **Decision (qBqE1nsP, 31 December 2026).** An import of a Google Takeout puts the notes into a new list, **Google Keep**, and the archived ones into an archived list, **Google Keep archive**. A note becomes a note, a checklist a task with a checklist, a label a tag.

  **Why:** it only adds, so nothing that's here can be changed by it, and undoing it is deleting two lists. Keep has no lists to copy, and a list per label would put a note with two labels in one of them only.

- **A second import adds only what's new.** Each note brought in carries a marker of where it's from (`importedFrom`: when it was made in Keep, the same in every export); one whose marker is here already, in the trash too (its own or its list's), is left as it is. Only a picture it still misses is put on it: a picture's time carries digits made of its name in Keep, so it's never there twice, also once others were added to the note or taken off it. Once the trash no longer has a note, its marker is gone too, and an import brings the note back.

  **Why:** Takeout is a snapshot, so people make another one later. What was changed here since is worth more than Keep's older text, and a note deleted here was deleted on purpose. Remembering the deleted ones for good would need a list of them that only grows.

- **The device reads the file, never a server,** and only the parts it needs: the zip's list of contents, the notes, and each picture when its turn comes. The kernel parses the notes on every app; the numbers in a zip are checked before they're used, and a file is unpacked up to the size it says.

  **Why:** the notes are plain text, which a server must not see. A Takeout can be many gigabytes, and it's a file from anywhere: it may be broken, or made to do harm.

- **What stays out is said, with its reason** and the first few names: colours, bold and headings, who a note was shared with, reminders (Takeout leaves out their time), notes in Keep's trash, and what couldn't be read.

  **Why:** people delete the original once they've moved. They should know first what isn't here.

- **The pictures follow the notes.** They're kept on the device first and go up behind the import.

  **Why:** the notes are there at once, offline too, and an upload that stops loses nothing.

- **An import that was cut off is said on its page, quietly,** until the same file brought the rest. This device notes that one began (`keepImportOpen` on the web, a file among the account's taken ones on the phones) and forgets it at the end.

  **Why:** a big export takes minutes, and an app closed meanwhile looks like it had everything. It isn't an error to stop anyone for: importing again completes it.
