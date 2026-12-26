# Feature parity is a manifest with tagged tests

> **Superseded in part** by [The switch to the native Android app doesn't wait for every gap](the-switch-to-the-native-android-app-doesn-t-wait-for-every-gap.md): when the Capacitor app retires.

2026-12-15 (8ALs0c9Z, epic AOu9VEaB).

The apps should do the same things: the web app, the native Android app being built, iOS later. `features/manifest.ts` lists every user-visible feature with a stable id and its status per app (`done`, `partial:<task>`, `gap:<task>`, `n/a:<why>`); UI tests name the features they cover in a comment line `// @feature:<id>` above them (the same line in Android UI tests); CI prints the feature × app matrix in every run's summary and warns when a pull request changes a feature on one app only. A commit trailer `Parity: <why>` waives the warning. The rules: [features/README.md](../../features/README.md). The Capacitor app retires only when the matrix shows no android-native gap.

The check starts informational and becomes blocking (`--strict`) once the inventory has been reviewed and every web spec that covers a feature is tagged.

**Why:** "feature parity across all the apps" needs something to measure against and a way to notice drift while both apps change. Existing conventions were used rather than invented where they fit: Playwright's tags (`@visual` already marks look-only tests) were the first choice, but a details argument makes Prettier re-indent the whole body of every test whose first line no longer fits (30,000 changed lines for the suite, conflicting with every branch on the specs), so the same `@feature:<id>` text sits in a comment line above the test; conventional commits' `feat` type as the signal for a user-visible change, and git trailers for the way out, which reach the merge queue too (a PR body doesn't). A test-coverage map (dev/coverage-map) would tie source files to specs, but a change to shared code reaches dozens of features and would make the check noisy; the tags and the `feat` commit are narrower and cheap to correct. A TS manifest (Node runs it as it is) over YAML: no new dependency, and its statuses are typed.
