# Phones: the card holds its buttons; the bar steps aside

**Why:** with the card's actions in two places (the card's own row and the bar), an open task
isn't self-contained; in Things 3 an open to-do is.

- **The card** (TaskDetail, phones, in place; a new task's card too) has the desktop card's bottom
  row (its buttons: [One task menu](one-task-menu.md)) and a **round ✓** at the end
  (primary colour, `detail-save`): it saves what's typed and closes, as Back does; a new task's ✓
  adds it. The title's checkbox completes.
- **The bar steps aside** (MobileNav `away`) while the card's task is the one selected (a new
  card: while it's the new card), so it comes back the moment the card starts to close. It sinks
  16 px and fades out in 160 ms (`--motion-pop`), and rises and fades back in. Translate and
  opacity only. `lib/card-bar.svelte.ts` only says which card is open now.
- **Undo while a card is open:** the bar is gone, so Undo is the small round dock (UndoDock) at the
  card's bottom: right under a card with room below it, else over its bottom, just above its
  bottom row (MainApp `cardRow`).
- e2e `card-bar.spec.ts`, motion scenarios `phone-card-bar`, `phone-new-bar`.
