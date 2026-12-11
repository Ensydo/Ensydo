# No formatting bar: a description is formatted by Markdown, typed or pasted

A description has no formatting buttons (bold, lists, link …) and no setting for them. It is
Markdown in `body`, edited as formatted text (see
[Pins, Markdown, colours](pins-markdown-colours.md)), and Markdown is the one way to
format it:

- **Pasted Markdown becomes what it says** (headings, lists, checkboxes, links, tables), not its
  signs saved with a backslash before each. Text that has nothing of Markdown's is pasted line by
  line, and so is a paste without formatting (Ctrl+Shift+V) and one into code.
- **Typed `[text](address)` and `- [ ] ` work**: a link, and a checkbox (not a bullet with `[ ]`
  as text).
- **Tables are kept, shown and edited as tables** (`@tiptap/extension-table`; Tab moves between
  cells and adds a row after the last). **Why:** a table that shows as nothing is lost from the
  text at the next edit.
- **A picture (`![text](address)`) is kept and shown as a link to it**, not reduced to its caption.
  The app still loads nothing from an address in a text by itself.
- **Headings of all six levels are kept;** levels 4 to 6 are the text's size in bold.

**Why:** a formatting bar off by default and hidden in a menu didn't reach the people it was for
(those who don't write Markdown), and it was rough: on phones it showed only while the description
had the focus and made the card jump by a line, a list button on a whole selection added empty
items, its link field dropped a bad address without a word. Good Markdown helps everyone who pastes
text from elsewhere, which is how most formatted text arrives; Ctrl+B and Ctrl+I still work, and a
link's menu (rest the mouse on it, or tap it) still edits it.

**Given up:** on a phone, a list or a checkbox needs its signs typed (`- `, `[ ] `).
