# Quick add reads a bare hour as the next one, keeps half-read rules as text

- **An hour 1–11 without am/pm ("call mom at 5", "um 5 Uhr") is whichever of 5:00 and 17:00
  comes next**, as Todoist reads it; a named day other than today ("tomorrow at 5"), a leading
  zero ("05:00") and the time of a weekday rule ("every monday at 9") keep chrono's reading.
  **Why:** chrono takes 5 a.m., tomorrow once it's past, so the reminder fired at 5 in the morning.
- **A repeat phrase read only in part stays text, with no rule and no date.** **Why:** a wrong rule
  saved quietly (monthly on today's day, Fridays lost, a one-off Monday) is worse than none. The
  phrasings read whole are in [Quick add reads more date, repeat and priority forms](quick-add-reads-more-forms.md).
- **A time written next to "tonight"/"heute Abend" is kept** (This Evening and 20:00); **"in the
  evening"/"abends" typed after 18:00 and before 22:00 is this evening** (today, This Evening, no
  time) instead of tomorrow 18:00.

When a German two-letter day name is a day is in [Quick add reads both languages](quick-add-reads-both-languages.md).
