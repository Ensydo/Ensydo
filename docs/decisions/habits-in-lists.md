# Habits in lists

- **A habit can be in a list**, shared with its members like the list's tasks (encrypted with the
  list key). Moving it into a list, to another or back out (habit details → ⋯ → Move to a list) is
  a copy plus a purge, like moving a task. The Inbox and archived lists aren't offered.
- **A new habit can go straight into a list:** the New habit editor asks which list (Only me by
  default) and, in a list, Together or Each of us. It opens set to a list from that list's ⋯ menu
  (New habit), the + of its habit block, and the + of its heading on the Habits page.
- **Whose check-ins count is chosen per habit when it goes into a list:** _Together_ (default:
  anyone's check-in counts, one track adding up everyone's) or _Each of us_ (everyone who joined
  has their own track, side by side). In Each of us, members join and can leave; leaving keeps
  their check-ins, so rejoining picks up the history. Whoever moves it in is in.
- **A list shows its habits as a block of rows above its tasks:** today's check, who checked in
  today (Together), the day's or week's progress, Join for an Each-of-us habit the user isn't in.
- **Today's strip shows the habits the user takes part in:** their own, every Together habit of
  their lists, the Each-of-us ones they joined. Reminders follow the same rule.
- **Check-ins are `habitLog` records, one per habit, person and year** (ID derived from habit,
  user and year), in the habit's space. Each person writes only their own, and a person's devices
  merge day by day. A Together day's count is the sum of everyone's; a check-in from the app sets
  the user's own count to what's left after the others'.
  **Why:** of the three ways (inside the habit record, one record per check-in, a log per person
  and year), this one has no conflicts between people, small writes, and a handful of records per
  habit even after years.
- **The user's own parts of a habit are a `habitPrefs` record in the personal space** (reminders,
  order, category, archived), for personal habits too. Reminders are personal: each member sets
  their own.
- **Old habits are folded, never rewritten.** Habits that still hold `checkins`, `reminders`,
  `order`, `category` and `archivedAt` in the habit record are folded after each sync (local mode:
  on start) by `foldOldHabits` (core `repo.ts`): the check-ins go into the user's habitLog of each
  year, merged day by day with what the log has; the rest goes into habitPrefs where it's newer.
  `resolveHabit` reads only the logs and habitPrefs. The habit record keeps its old values, unread.
  **Why:** an `entries` field can't be emptied for good (merging brings entries back), and leaving
  the values means no stored value is changed or dropped. Folding after every sync (it writes
  nothing once done) also covers a habit that arrives later, from a restored backup or a device
  that was offline.
- **What members see:** everything in the habit and its logs (who checked in when, skips,
  streaks); the Move dialog says so. The server learns no more than for tasks: which space was
  written and when (a log's ID is derived like a read record's).
