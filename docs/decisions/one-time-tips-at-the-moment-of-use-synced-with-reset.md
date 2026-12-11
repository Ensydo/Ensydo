# One-time tips at the moment of use, synced, with Reset

`lib/tips.svelte.ts` lists the tips; each names the button it points at (a selector) and how often the slow way is used before it shows. `TipBubble.svelte` shows a due one when the screen is calm (no sheet, menu or selection, nothing touched for 1.5 s, its button in sight). Examples: drag + (after 3 tapped +), slide the bar (after 3 taps on a bar menu's items), swipe (after 3 long-press selects).

- **Never when the fast way was used:** using it marks the tip seen without showing it.
- **Not in a device's first start, at most one a day, each once:** tips are for habits, not for the first look around. A tip counts as seen only after Got it; a touch elsewhere snoozes it (again on a later start, twice at most, `lib/tip-snooze.ts`).
- **Synced:** `tips` (on/off) and `tipsSeen` (name → when) are settings fields, so a tip seen on the phone doesn't come again on the laptop. The counts and the once-a-day mark stay per device.
- **Off and Reset in Settings › Help:** the tip switch is there, and "Show all tips again" empties `tipsSeen` and the counts. The bubble links to all tips ([Help & tips cards](help-tips-cards-in-settings-help.md)).
