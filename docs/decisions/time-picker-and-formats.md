# Time picker and formats

- **One time picker everywhere** (a task's time, habit reminders, and an all-day task's custom reminder on phones): suggested times, then wheels for hours and minutes (5-minute steps, every minute with "Exact"), then Set. On desktop a time can still be typed above the wheels. No typing on phones.
  **Why:** wheels work by thumb; 5-minute steps cover most times, with an exact switch for the rest; typing is faster with a keyboard.
- **Time format, date format and the first day of the week are synced settings** (settings record: `timeFormat`, `dateFormat`, `weekStart`), each "Automatic" by default (from the app's language and the browser's region). The week start applies to the calendar, the repeat and habit weekdays, and weekly habit goals (core's `weekOf(date, start)`).
  **Why:** they're about the person, not the screen.
