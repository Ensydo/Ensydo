# Buying Sync in the Play build: one store interface, Play Billing in the app

The server side is [Payment providers](payment-providers-creem-and-google-play.md). The Play build shows Play's prices (yearly preselected), Google's own purchase sheet, "Paid on the web" / "Paid through Google Play", manage and cancel in Play, and switching monthly to yearly.

- **One store interface in the web app** (`lib/store/index.svelte.ts`: `prices`, `buy`), a way per store: `web` (the provider's checkout) and `google_play` (Billing.kt through the Native plugin). `currentStore()` picks it by platform; Apple's StoreKit adds a third without touching the screens. **Why:** Settings › Plan and the move into an account never call a store's own API.
- **The native side is thin** (Billing.kt, Play flavor only; the F-Droid build answers "unavailable"): product details with every offer, the purchase sheet (`obfuscatedAccountId` = the billing account), the purchases held. Which offer to buy, the prices to show and sending the token to `POST /billing/verify` are in TypeScript (`lib/store/play.ts`, unit tested). The server acknowledges what it stored.
- **Buying during our free trial:** the button is always there; the app buys the free-trial offer tagged `trial-<n>d` whose days cover the trial's days left, the shortest that does (under 3 days: Play's shortest, 3), so Play bills when our trial ends. No such offer, or no trial: the base plan, billed at once. The Play Console needs the offers `trial-3d` … `trial-14d` on both base plans.
- **The Play build never links to the web to pay or to manage** (Play policy): a plan paid on the web says so in words only. The web app links a plan bought in Play to Play's subscriptions page.
- **Restore:** at start, purchases Play still holds unacknowledged (the app closed before the server answered, a reinstall) go to the server again; acknowledged ones it has already. A purchase made for another billing account is never sent.
- **Prices are flat in every currency** (no .99), set in the Play Console per country; the app shows what Play reports.
- Behind the developer flag `play-billing` until it has been through Play's license testers on the closed track.
