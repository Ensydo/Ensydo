# New tasks go to the end of their list or section

A new task goes after the last task of its section, or of the list's tasks without a section: phone +, desktop T, N and the header's +, a section's or column's Add a task, the Inbox's quick add (I), the share target and Android's quick add, a calendar event made a task, importers, and `ensydo add` (`--top` puts it first). The card it's written in opens there: when that's far down a long list, the list glides there first, then the card opens. Phone + picks the section in sight, else the one scrolled into. In views of several lists (Today, Upcoming, a tag) the card stays where it opened; the row goes where the view sorts it, after the tasks it ties with. The order key is `orderAtEnd` (core `tasks.ts`); done tasks of the section count, so a new task never lands above a done one shown in place.

**Why:** typing "Book hotel", "Pack bags friday", "Check train times" one after another should give them in that order, not reversed.
