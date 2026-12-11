# 2026-11-30: A day's amount goes up to 99999

A routine's target and step and a day's check-in `count` go up to 99999 (`MAX_DAY_AMOUNT`), not 999: routines must support quantities larger than 999, e.g. 2000 ml.

- **Why 999 before:** a check-in above it fails an older client's validation, so that client can't open the person's log for that year. The editor kept a day's amount below 999 to avoid that (2026-11-26).
- **Why that no longer holds:** 999 ml is not even a day's water. A client from before keeps such a log unopened (pending, retried on every sync), and its own edits to that record don't go through because the server only writes a record still at its `base_seq`. So nothing is lost: an old build shows the log as it last saw it until it's updated, which our "compatibility between our own apps may break, data must never be lost" rule allows (AGENTS.md).
- **The routine itself too:** builds v0.672.0–v0.677.0 validate a routine's `amount` with the same 999 cap, so a routine with a target or step above 999 stays pending there as a whole (a new one doesn't show, a known one keeps its old version; they can't check in on it). Older builds drop the unknown `amount` and read it as once. An old build that can read the routine but not its log writes its check-in with `base_seq` 0: the server answers with a conflict every sync, and the newer client merges it day by day once that build is updated.
- **Why 99999:** five digits fit the editor's fields, cover ml, minutes and steps for a day, and still keep a day's sum (target × times a day) far from any number trouble.
