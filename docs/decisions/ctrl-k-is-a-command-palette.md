# Ctrl+K is a command palette

> **Superseded in part** by [T writes a task, N a note](t-writes-a-task-n-a-note.md): T writes a new task; S and Shift+S date the open task today and tomorrow.

- **Search also lists commands** (`workspace/commands.svelte.ts`): go to a view, new task, Settings, show or hide the sidebar, and, for the open task, complete, date (Today, Tomorrow, Next week, No date), priority and move to a list. They run the existing actions. A leading `>` lists commands only; moving is found by typing ("move to work"), not listed up front.
  **Why:** one place to find any action, and a keyboard route to what is otherwise a menu. Commands come after tasks in plain searches so a few matching letters never take Enter away from a task.
- **Single keys act on the open task** when no field, menu or dialog has the keyboard: `C` complete, `T` today, `Shift+T` tomorrow, `0`-`3` priority, `M` opens the palette at "move to". The palette and `WindowShortcuts` read the same command list, so the key shown is the key that works.
