# Start dates, deadlines and Things' views

- **A task's date is when it starts (`start` in the data, see [The start date is `start` in the data](the-start-date-is-start-in-the-data-due-stays-as-its-old.md)); a deadline is a second, optional date** (`deadline`, with its own reminders, no repeat). Once a start date has come, the task is in Today; one that started on an earlier day, or missed its deadline, is in Today's Overdue group ([Overdue dates are red, everywhere](overdue-dates-are-red-everywhere.md)).
  **Why:** the design follows Things: "when do I want to work on it" and "when must it be done" are different questions.
- **Views: Inbox, Today, Upcoming, Anytime, Someday.** Today: started or deadline today/missed. Upcoming: a start or deadline later, by day. Anytime: open tasks that have started or have no start date. Someday: put off with "Someday" in the date menu (`someday`, cleared by picking a date). Adding in Today starts the task today, in Upcoming tomorrow, in Someday puts it off.
- **A repeating task's deadline moves with it** by the same number of days as its start.
- The CLI shows a task's deadline (`deadline …`) next to its date and sets it with `--deadline` and `--deadline-remind` (`--deadline none` drops its reminders too, as the app's Remove deadline does).
