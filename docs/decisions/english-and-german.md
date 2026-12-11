# English and German

- **Paraglide (inlang) with messages in `apps/web/messages/{en,de}.json`; components use `m.key()` from `#lib/i18n.js`.** The language is the one chosen in Settings (per device, `ensydo:language`), else the browser's, else English; `src/lib/i18n.ts` resolves it, not Paraglide's strategies.
  **Why:** Paraglide compiles messages to tree-shakable functions with types, and works in the service worker too. Its own browser detection stores the detected language as if the user had chosen it, so "like the browser" couldn't be told apart.
- **The plugin that reads the message files comes from `node_modules`, not a CDN** (`project.inlang/settings.json`).
  **Why:** builds shouldn't download and run code from the network.
- **Quick add reads German and English dates and repeats** ("morgen 15 Uhr", "jeden Montag", "alle 2 Wochen"); see [Quick add reads both languages](quick-add-reads-both-languages.md). Emoji search and Lucide's icon categories stay English (their data is English).
- **The Inbox's name is the app's,** shown in the current language; the stored name isn't used.
