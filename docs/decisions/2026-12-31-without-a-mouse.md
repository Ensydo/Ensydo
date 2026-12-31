# Without a mouse: Alt and an arrow key move things, and the focus is never lost

- **Alt+↑ and Alt+↓ move what has the focus** (a task, a checklist line, a list in the sidebar) one place, a task at a section's edge into the next section; Alt+Shift+← and → move a board's card to the next column. Each says where it went to a screen reader. dnd-kit's keyboard dragging (Space, arrows, Space) is gone from rows.
  **Why:** it made every row a button around its own buttons, so a screen reader read a whole row as one name and couldn't reach what's in it, and explained itself in English only. A single key also does what took three. Alt+← alone is the browser's Back, so columns take Shift as well.
- **In a sorted list the keys only go to the next group,** never past a neighbour.
  **Why:** dragged there, a task takes its neighbour's date or priority; by key that would change it unseen.
- **The keys move a task only to where it can still be seen:** past folded groups, days and priorities with nothing in them, and tasks the page filter hides; never to another list, and never several selected ones.
  **Why:** a drag shows the empty groups while it lasts, a key press doesn't: the task would be gone, and the next press would move its neighbour. Another list has other readers, which the menu's Move to makes a choice of.
- **Opening a task with the keys puts the focus into it, closing it gives it back to its row,** or to the next one when the row is gone. A mouse press stops this until the next Tab.
  **Why:** the focus fell back to the top of the page, and every task cost the whole way down again. With a mouse nobody asked for the focus to move.
- **A group of choices or tabs is one Tab stop, and the arrows only move the focus;** Space or Enter chooses.
  **Why:** Settings took 18 presses to get past. A choice here often does something at once (saves, syncs), so none is made on the way to another.
- **The code for this loads with the first Tab** (`lib/keys-only.ts`, `lib/choice-keys.ts`).
  **Why:** most people never need it, and the start has a size budget.
