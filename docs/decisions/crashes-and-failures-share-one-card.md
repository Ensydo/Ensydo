# Crashes and failures share one card, which asks for a report

Something going wrong shows one card, whatever it was: a part that crashed or an error nobody
caught ([the toast](unexpected-errors-show-a-toast-the-app-stays.md)), and something that failed
and needs the user (a change not saved, a task not saved, a file not attached, an export: the
problem banners of `REPORTED_BANNERS` in `lib/asked-report.ts`). Notices that only inform (offline,
the plan, offers) stay banners. On phones the card sits at the top of the screen, where the
activity card shows; on desktops it's a pill at the bottom of the main pane, as Undo. It's round,
with a red disc, and is swiped away (up or sideways on phones, down or sideways on desktops) or
closed with Escape. A crash's card goes by itself; a failure's stays until it's answered and says
what to do. With Send diagnostics off it offers Send report: that one error, shown first, never
with task details, not tied to anyone. `CrashCard.svelte`, `lib/asked-report.svelte.ts`,
`lib/swipe-away.ts`, e2e/asked-report.spec.ts.

**Why:** the user's picks in /dev/report-prompt (8hkzzCvi, 2026-12-03/04): one look for all three
cases ("all 3 should show … not in 2 different ways"), the Undo card's shape, swiped away; at the
bottom of a phone the room is +'s, the scroll button's and Undo's, and a card above + was "super
duper ugly", so phones show it at the top. With diagnostics off by default, asking at the moment
something goes wrong is how errors still reach us.
