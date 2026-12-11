# Activity notifications: who did what first, then what it's about

Every notification about others' activity has the same shape (`lib/activity.ts`): the title is only who did what ("Ana commented", "Ana hat kommentiert", "Ana joined"), the body is what it's about (the task or list), then a comment's first line, with the task cut to 40 characters so the comment shows. In-app notes put both on one line: `title · body`. **Why:** titles like "Ana hat „<long title>“ kommentiert" were cut off before the verb (German puts it last), and each kind had its own layout. A title without user content stays short in every language, and whatever gets cut is the end of the body.

The task or list is in the language's quotes (“Milk”: Oat milk / „Milch“: Hafermilch), so it reads as a name and doesn't run into the comment. **Why:** a bold span would only work on Android, and Android's MessagingStyle only for comments; quotes work in every notification and in the in-app note.
