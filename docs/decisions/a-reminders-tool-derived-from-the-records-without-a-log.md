# A Reminders tool, derived from the records, without a log

> **Superseded in part** by [A simpler When menu](a-simpler-when-menu-type-four-quick-starts-one-calendar.md): the When menu's reminders are no longer grouped "Before it starts" / "Before the deadline"; the start's are on the Reminder chip's page, the deadline's on the Deadline page.

Updates › Reminders shows the reminders of tasks and habits: the missed ones (fired in the last 7 days and the task still open; habits only today, until done) and the ones coming up. Its layout is in [Updates is one feed of task cards; Reminders is an agenda](updates-one-feed-of-task-cards-reminders-as-an-agenda.md), what the bell counts in [For you is New, then Earlier; the bell counts only unseen missed reminders](for-you-is-new-then-earlier-the-bell-counts-only-unseen.md). Everything comes from core's `reminderTimeline`, which `scheduledReminders` wraps, so the server, Android and the tool can't disagree.

**Why:** a log of what fired would be per device (each fires its own), needs storage and a dismiss state, and Android's native alarms would have to write into it. Derived, every device shows the same, offline too, and a reminder dealt with anywhere (done, checked in, snoozed) leaves Missed by itself, so there's no read state to sync. What it can't show (a reminder removed or a task deleted after it fired) no longer needs anyone.

## Login screen

- **One sign-in screen** (email + password, a small passkey link), the passkey sheet opening by itself where the browser can tell there's a passkey (`mediation: 'immediate'`), an unlock screen ordered by effort (passkey, another device, then typing), a one-time passkey offer per device after a slower unlock, and one "Sign-in & unlock" section in Settings. No identifier-first step.
  **Why:** an identifier-first step would tell anyone which emails have accounts, and password managers fill a single form best.

## A new task given up before it's added is kept

- **Escape, or a card or sheet closed without a title, keeps what's written** (title, description, checklist, dates, tags, files, …) in the local database (`drafts` table, `lib/kept-draft.svelte.ts`), and the next new task, wherever it's started, begins with it, with a "Draft restored ✕" chip that starts empty instead. Its place (list, section) is the new one's. The trash button (⋯ → Delete task) throws it away for good. Only one is kept, and it goes with the database at logout.
  **Why:** Escape is easy to hit by accident; the trash button is the deliberate way out.

## Quick add sets the deadline with braces

- **`{fri}`, `{tomorrow}`, `{next friday 5pm}`, `{24.12.}` set the deadline;** the braces leave the title (as start-date words do), and are marked in red, apart from the start date. Only braces that hold a date and nothing else count, the first such; others stay text, as does one clicked to stay text. A deadline picked with its button wins. `24.12.` (day and month) is also read as a start date in German.
  **Why:** braces don't clash with titles; word forms like "by fri" misfire on "Pay by card".

## One When menu

- **The start date, the deadline and the reminders are set in one When menu, opened from one chip** ("Fri → ⚑ 3 days left", "Due by 31 Oct" for a deadline alone); its layout is in [A simpler When menu](a-simpler-when-menu-type-four-quick-starts-one-calendar.md). Reminders are grouped "Before it starts" / "Before the deadline"; the data stays `reminders` and `deadlineReminders`, and there are no reminders at a fixed time.
  **Why:** two chips with a Reminder row each made it unclear which date was for what and where reminders lived; planning a task needs no idea of deadlines.
