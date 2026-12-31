# Your week is a tab of the Archive

A look back at the last seven days (bgP4IqRS): how many tasks got done each day, and which have
waited longest past their date, with Move and Let go beside each.

- **It lives with Completed, in the Archive** (web and desktop: its first tab; Android and iPhone: a row in Browse's Archive group). Nothing opens it by itself: no notification, badge or card on Today. **Why:** looking back is for a quiet moment the person picks; put in front of the day's work, it would nag.
- **The last seven days ending today, not a calendar week,** and no arrows to earlier weeks. **Why:** it's never empty on a Monday, and older done tasks are in Completed already.
- **No points, scores, streaks or comparison with the week before.** **Why:** it's there to help decide what to do next, not to grade anyone.
- **"Waited too long" is a task at least a week past its date,** the longest first, five at a time until all are asked for. A task without a date isn't there. **Why:** only a date says when something was meant to be done; an undated task may be waiting on purpose.
- **Letting go is Won't do,** never deleting: the task stays in Completed and can be reopened. Repeating tasks ask whether it's just this one or the series. **Why:** it's one tap, so it must be easy to take back.
- **Moving is the overdue tasks' Reschedule for just the one task** (`Event::Reschedule` with `ids`). **Why:** the same days, times and Undo, and no second way to move a date.
- The screen only reads (`crates/ensydo-core/src/screens/week.rs`; the web's `week.ts` lays out the same, held together by `week.fixture.json`) and stores nothing, so it works offline and needs no server.
