# The back gesture's preview is native only

- **The web app has no predictive back**, in the browser or in the web-based Android app: nothing follows the finger. Back closes what's on top (`lib/back.svelte.ts`), then goes to the page before.
- **The native Android app has it** (`ui/BackPeek.kt`): the open card, the search and pages follow the gesture and show what's below.
- **Why:** the owner's decision (2026-12-22): it's a feature of a native app only. The web's version, never on by default, needed a plugin that took Back over, snapshots of the lists and a bridge call for every step of the gesture.
