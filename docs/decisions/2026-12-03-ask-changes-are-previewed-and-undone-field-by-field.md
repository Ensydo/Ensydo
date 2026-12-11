# Ask's changes are previewed and undone field by field

Ask (plan RDDu4kBq, a9p7Ewvq) may change existing tasks only after a before → after preview with
a checkbox per field, at most 50 tasks per answer. "Undo last Ask change" puts the last applied
change back for 24 hours, field by field. Suggest steps (a task's ⋯ menu) shows the model's steps
as faded drafts under the task, made subtasks only once kept.

- **What Ask may change:** title, start, deadline, priority, tags, list, done. Never delete, never
  routines (they aren't sent).
- **Repeating tasks:** a new start moves the series (said beside it); checking one off isn't
  offered (which occurrence is the person's call).
- **Subtasks** move only with their task; a move says its subtasks go along. Notes have no done.
- **Shared lists:** the preview names their people; a move between lists of different people
  starts unticked.
- **Sync conflicts:** a field whose value changed since it was shown (another device, another
  person, a hand edit) starts unticked, before applying and before undoing; ticking it overwrites
  that change. Undo finds a task moved since by its former IDs.
- **The undo record** stays on the device, sealed in the AI database (`<account db>-ai`, gone at
  logout), one at a time: a new Ask change replaces it, an undo removes it.

**Why:** a model's bulk change is the one AI action that can quietly undo a person's own work, so
nothing is written unseen, and undo must never overwrite what changed since (the user asked for a
24 h undo, 2026-11-30). Per field rather than per task, because a conflict is usually one field
(the priority someone else set) while the rest of the change is still wanted.
