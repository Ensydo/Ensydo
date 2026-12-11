# Help & tips cards in Settings › Help

Settings › Help has **Tips**: a card per fast way (`lib/help-cards.ts`), each with a looping demo (`HelpDemo.svelte`: grey bars in CSS keyframes, 4 s, paused out of sight, a still with reduced motion) and **Try it**, which closes Settings and points the tip bubble at the real button (`tips.point`; a matching one-time tip counts as learned). The page also has the showcase project, the tip switch and Show all tips again; the shortcuts overview is in the Keyboard card.

- **Cards for this screen only:** the bottom bar's on phones, swipe and long-press on touch screens, keys and Ctrl/Shift-click with a mouse; quick-add marks everywhere. **Why:** a card for a gesture the screen hasn't got can't be tried.
- **Same set as the bubbles** ([One-time tips at the moment of use](one-time-tips-at-the-moment-of-use-synced-with-reset.md)): a new fast way gets a `TIPS` entry and a card. **Why:** one place to look them up again after a bubble was dismissed.
- **Demos in CSS, no video or words** (only quick add types its example): they follow the theme, dark mode and language, and weigh nothing.
