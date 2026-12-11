# Feedback without toasts

> **Superseded in part** by [Crashes and failures share one card](crashes-and-failures-share-one-card.md): failures that need the user show on the crash card, not a banner; on phones Undo is a card above the bar ([What the app tells is on the islands' material](what-the-app-tells-is-on-the-islands-material.md)), not a round button.

- **No toasts. Each kind of feedback has one place** (`lib/feedback.svelte.ts`):
  - **Undo** (something that can be taken back): `UndoDock`. Phones: a round button in the
    bottom left corner, above the bottom bar (it moves up and fades while a dragged + needs that
    corner, and it rides above the batch bar). It says what happened for 1.5 s (a short caption
    where given), then shrinks to its icon; a ring runs down its 6 s; swiped down it goes now.
    Desktops: a pill at the bottom of the list pane (never over the sidebar), paused while the
    pointer or focus is on it, Escape lets it go, Ctrl/⌘Z undoes the newest. One shows at a
    time; a newer one replaces it, and the older ones still take Ctrl/⌘Z until their own time
    runs out. Deleting for good happens when it goes.
  - **Moved elsewhere** (moved to a list, added with ~List, made from a calendar event): the
    Undo carries a chip of the list it went to, which opens that list with the task lit.
  - **Needs you** (a change not saved, a link without access, an export or download that
    failed): a banner under the page header (`Notices`) until it's closed. Errors of one field
    (a file too big, a comment not sent) show at that field.
  - **Everything else answers in place or not at all**: Copy link says Copied in its menu, a
    changed password says so under its button, an accepted invitation opens the list, an invitee
    shows in the members. A new version is a row in the account menu with a dot on the picture.
  - A few things with no place of their own get a short note where the Undo goes (the email
    just verified, why a row can't be dragged, Link copied by keyboard).
  - The one exception: [unexpected errors show a toast](unexpected-errors-show-a-toast-the-app-stays.md).
  - Failures that need the user (a change not saved …) show on that same card, not a banner:
    [Crashes and failures share one card](crashes-and-failures-share-one-card.md).
- **Why:** toasts covered the bottom of the list and said everything the same way (undos,
  errors, "Link copied", updates), so nothing told what deserved one.
