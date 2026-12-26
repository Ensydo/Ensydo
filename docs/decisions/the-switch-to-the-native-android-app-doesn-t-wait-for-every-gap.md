# The switch to the native Android app doesn't wait for every gap

Part of [the switch](../native-switch.md) (RnuUe3AC), and in force with it.

The native app may replace the Capacitor app with some features still a `gap` for Android in [features/manifest.ts](../../features/manifest.ts), as long as nobody loses one they had in the Capacitor app, or the order for the switch accepts the loss by name. This replaces the rule that the Capacitor app retires only when the matrix shows no gap ([the decision it was in](2026-12-15-feature-parity-is-a-manifest-with-tagged-tests.md)). The gaps stay in the manifest, each with its task.

**Why:** the rule was there so that an update takes nothing away, and these gaps don't:

- **Ask and suggested steps** (RDDu4kBq) are behind developer flags on the web too.
- **Buying Sync through Google Play** (VGdZPQAR) was behind a developer flag in the Capacitor app.

Waiting for them would keep people on the older app for features it doesn't have either.

**Open: search by meaning** (rOhEQvBu). This gap does take something away: search by meaning is on by default in the Capacitor app, which downloads the model on Wi-Fi while charging ([decision](search-by-meaning-runs-on-the-device.md)). The order for the switch settles which of these stays here:

- **With it:** the native app has search by meaning before the switch, so nobody loses it.
- **Without it:** the switch goes ahead and the loss is accepted. The release notes say: "Search on Android doesn't find related tasks by meaning for now; it still finds them by their words."
