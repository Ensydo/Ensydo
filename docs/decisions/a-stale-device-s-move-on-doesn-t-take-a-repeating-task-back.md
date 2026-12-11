# A stale device's move on doesn't take a repeating task back

A completes a daily task Mon→Tue and then Tue→Wed; B, offline and still on Mon, completes Mon→Tue later. B's start date is stamped newer, so under plain LWW the task would go back to Tue, an occurrence already done (and the deadline and a count's `left` with it).

An item counts how often it moved on: `occurrence`, +1 on every completeItem and skipItem (read as 0 when missing). When a merge of a pulled record (`mergeIncoming`, also on push conflicts) brings two versions with different counts and the merged start date, `due`, deadline, repeat end or count differ from those of the version further on, `keepMovedOn` sets them back to that version's values as a local edit, stamped newer, and pushes it. Two devices that do this at once write the same values.

- **A write, not a merge rule** (the start date and friends following the larger count inside `mergePayloads`): clients without the rule merge `occurrence` and the dates LWW, so an old client and a new one would each compute a different merge and push their result back and forth. A fresh write is plain LWW for everyone, so old clients take it too. Their own completions don't count, so a stale old client can still move a task back.
- **Undo still works:** it moves the start date back with `updateItem` and leaves the count, so versions with equal counts merge LWW as before.
- **What it costs:** an offline edit of the start date, deadline or repeat end on a device that is behind (it hasn't seen the other device's moves on) loses to the version further on, even when it's newer.
- **Why:** completing an occurrence twice is already merged into one copy (`occurrenceRecordId`); the task itself mustn't go back to an occurrence that's done either.
