# Links in checklist lines open with a tap

> **Superseded in part** by [Links in checklist lines have the other links' menu](links-in-checklist-lines-have-the-other-links-menu.md): a tap shows the link's menu (open, copy, edit, remove), it doesn't open it at once.

A checklist's line shows its links as a task's title does (RVjr348K), found by the same code: the
web's `TitleText` over `links.ts`, the core's `titleLinks` on each line (`screens/task.rs`), which is
worked out for the screen and never stored.

- **A tap or click on the link opens it; anywhere else on the line edits it,** and holding the line
  drags it, on its link too. On Android a link in a title brings a menu instead.
  **Why:** lines are short and often nothing but a link, and a line is edited beside it.
- **While it's edited, a line shows the text as it's stored.**
  **Why:** showing a link must never change what's stored, and `[text](url)` can be edited.
- **The links are stops of their own for the keyboard and screen readers.**
  **Why:** the line's field has the raw text; without them, only a finger could open the link.
- **Android gives a new or changed line's bare links their page's title,** as it does in a task that
  exists; the web does so in new tasks only, so not in a checklist.
  **Why:** each platform treats a line as it does a title.
