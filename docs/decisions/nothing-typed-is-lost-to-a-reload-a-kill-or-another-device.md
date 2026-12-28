# Nothing typed is lost to a reload, a kill or another device's change

- **A new task is saved on the device as it's written**, 300 ms after the last change and when
  the page is hidden (`keptDrafts.save`, the `drafts` row `new`), not only once it's given up.
  **Why:** an update's reload or Android killing the app in the background would take it along.
  After one, it's the kept draft the next new task starts with; once it's added or thrown away,
  the row holds what was kept before again (`release`). Its files have a row of their own
  (`new:files`), written only when they change, not with every word.
- **A description that changed elsewhere while it's typed in here is merged, not written over**
  (`task-detail/edit-buffer.svelte.ts`). The details keep the text the field was written from and
  the newest the task has; a save is core's line merge of the two with what's typed
  (`mergeTyped`), and leaving the field shows the merged text. A title is last-write-wins:
  one that came in while it was typed in shows once the field is left. **Why:** if the field kept
  its text after the change came in, the next keystroke would save the old text and delete the
  other side's lines everywhere, before sync's three-way merge ever saw them.
- **The write merges a task's description once more** (xPVCgqqw): what's typed in it, on the web
  and in the phone apps, is saved with the text it was typed over (`updateItem`'s `was`, the core's
  `writeText`), and the kernel merges it with what's stored at that moment, in the write's own
  transaction. **Why:** a change can be stored and not shown yet (for a moment on the web; for as
  long as somebody types on the phones), and a write over it would delete its lines on every device:
  it's based on them, so sync has nothing left to merge. **Each save is what
  changed since the one before it, applied to what's stored** (`mergeTyped`), which has that one in
  it: the engine needs no memory of the typing, and what others put in, take out or put back in the
  meantime holds. A line written right below or above the one being typed is a change of its own
  there, not a conflict as in sync's merge: else each save would leave a line half typed. Only a
  line both sides changed is there twice, once in each version. A description typed over one
  that's kept over a restart is merged by the start itself and written without `was`. If the app is
  closed right after a save that was merged, the start can have such a line twice: rather that than
  a line less. Turning a description into a checklist and back, and list descriptions, still replace
  what's stored.
- **Edits in the details go to the task they were made in** when another task opens in their
  place: the comment field is emptied without an update event (else it's saved as the next task's
  empty draft, deleting it), a checklist write after its tick's pause or typing's goes to the
  task it was made in, and a half-typed subtask is dropped.
- **Svelte's client build in unit tests**: `*.client.test.ts` files run in vitest's `client`
  project (`vitest.config.ts`, `dev/client-env.ts`), where `$effect`s run as in the browser
  (with `$effect.root` and `flushSync`). **Why:** the server build the other tests use runs no
  effects, so the edit buffer's reaction to a change coming in couldn't be tested.
