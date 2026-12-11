# A simpler When menu: type, four quick starts, one calendar, chips

One menu for everything about time.

- **From the top:** a field to type the date in (quick add's parser, English and German: `fri
3pm`, `tonight`, `every mon`, `{fri}` for the deadline, `someday`; what it reads shows below it
  and Enter sets it, `lib/when-text.ts`), four quick starts (**Today, Evening, Tomorrow, Next
  week**), the calendar, then the chips **Time · Reminder · Repeat · Deadline**, each showing its
  value once set. They sit two by two: in one row on a phone they wrapped or cut their values
  ("Remin…") as soon as two were set. Phones keep Clear and Done in the sheet's head, desktop a
  Clear/Done footer.
- **The calendar always picks the start.** The deadline is not a mode of it; a deadline shows as a
  red ring in it.
- **Each chip opens a page** (phones: in the sheet's place; desktop: a menu beside the chip). The
  Deadline chip's page has quick days (Today, Tomorrow, Weekend, Next week), its own calendar (the
  start marked), its time (a page of its own), its reminders, and Remove. The task menu's Deadline
  opens the menu on that page. Duration is on the Time page (only with a time). The Reminders page
  holds the start's reminders only.
- **Someday has no tile:** typing "someday"/"irgendwann" (from three letters) offers it; the
  field's placeholder names it.

**Why:** a menu of sideways pills, a calendar that switches between two dates, rows, a deadline
block and a banner fills a phone's screen. Like Things, the common case (a day) is one tap or a
few typed letters, and the rarer extras sit in chips that say at a glance what's set.
