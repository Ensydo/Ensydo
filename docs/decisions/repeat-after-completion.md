# Repeat after completion

Repeat rules have an optional `from: 'due' | 'done'` (missing = `'due'`, so old records are unchanged). With `'done'`, completing counts the next date from the completion day ("every 3 days" done on the 20th is next on the 23rd), keeping the time of day. Weekly rules with named weekdays pick the next listed weekday after the completion day. The repeat panel offers "On schedule" / "After completion"; quick add reads "after completion" / "nach Erledigung".
**Why:** as in TickTick and Things: chores like "change the filter" should come a fixed time after they were actually done, not pile up when late.
