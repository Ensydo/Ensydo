# Quick add reads more date, repeat and priority forms

Follows [Quick add reads both languages](quick-add-reads-both-languages.md). Rows in
`packages/core/src/quickadd-titles.test.ts`.

- **Dates:** "12.10" without its last dot after a little word ("am", "bis", "on") or before a
  time ("12.10 um 15 Uhr"), or as the title's last word; "24 Dezember" without the dot; "the
  24th", "24th" at the end, "am 1."; "next month", "nächsten Monat", "nächstes Jahr" (its first
  day, and only when no other date is in the title); "am Wochenende" (the coming Saturday),
  "Ende des Monats", "zum Monatsende". A bare day number (the 24th, am 1.) counts only when the
  end, a time or a little word follows it ("the 3rd quarter", "zum 3. Geburtstag" stay text).
  Not read: "Anfang Dezember", "mid december" (no clear day), "eod" (no agreed time).
- **Times:** "halb 3", "viertel nach 3", "viertel vor 3", "dreiviertel 3", read like "2:30"
  (the next one, as a bare hour is); "15h" for 13 to 23 (a task doesn't last 15 hours; "2h"
  stays text).
- **Repeats:** "every other week/day/sunday", "every three weeks", "biweekly", "fortnightly",
  "alle zwei Wochen", "jede zweite Woche", "jeden zweiten Montag"; "mondays", "montags",
  "weekdays", "werktags" as the title's last words ("Mondays report" stays text); "every 15th",
  "every month on the 15th", "jeden Monat am 1.", "jeden 1." (monthly, from the next such day;
  the 31st in a short month falls on its last day); "every dec 24", "jeden 24.12." (yearly);
  "every morning", "jeden Abend" (daily at the part of the day's time, from the next one).
  These are read whole, not partly.
- **Priority:** "!1" to "!3" are low to high, **as the keys 1–3 on an open task** (Shortcuts:
  "1 low, 2 medium, 3 high"). **Why:** the reverse order (!1 high) would contradict the app's own
  keyboard, so the keys win. "!!" and "p1" stay text.
- **Date ranges** keep the range in the title and start on the first day: a deadline means "must
  be done by", not a holiday's last day.
