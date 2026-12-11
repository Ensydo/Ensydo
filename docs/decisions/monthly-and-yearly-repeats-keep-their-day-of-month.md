# Monthly and yearly repeats keep their day of month

Monthly from Jan 31 goes Feb 28, Mar 31, Apr 30 (not stuck on the 28th after February); yearly
from Feb 29 goes Feb 28 in common years and back to Feb 29 in leap years, like TickTick and Google.

- **The rule gets an optional `day` (1–31)**, written by a completion or skip only while the date
  is cut short by a short month (Feb 28 for the 31st) and removed again once it's back on that
  day, so most moves don't write the rule at all. It counts only while the date is the last day
  of its month and before `day`; otherwise the date's own day wins. So a date moved by hand, or
  stepped on by an older client (which ignores `day` and drifts to Mar 28), never jumps to a
  stale day. Rules without `day` work as before until they're cut short.
- **Why in `repeat` and not its own field:** clients keep unknown keys inside values
  (`keepUnknown`), and losing `day` to a client older than that only brings back the old drift,
  no data loss.
- **"From done" rules** count a month from the completion day and keep no day.
- **The stale-device guard** (`keepMovedOn`) brings `repeat` back from the version further on when
  it differs only in `day`; other edits of the rule on the device behind still count.
