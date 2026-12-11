# Releases upload to Google Play's internal testing

Every release's App Bundles go to Google Play's internal testing by themselves; moving a build on to closed testing and production is done by hand in the Play Console.

- **A release job of its own (`play`, after `android`), not a step at the end of `android`.** It downloads the bundles the `android` job attached and uploads them (`packages/release/src/play.ts`, Google's `@googleapis/androidpublisher` client for the API and its auth; `play-google.ts`).
  **Why:** a Play failure must not fail the release, and a job nothing waits for can go red alone. And re-running the failed `play` job on its release run re-does the upload, the same way every release takes.
- **A failure is a red `play` job**, which holds nothing else back. No issue is filed by CI and the release text isn't touched.
  **Why:** the warning already reaches whoever released, with the run's link; the release text is what the app's users read.
- **Without the secret `PLAY_SERVICE_ACCOUNT_B64` the job skips with a log line and is green**, and it installs only the release tool's packages (`pnpm install --filter @ensydo/release`), in a step without the key.
  **Why:** forks and self-hosters have no Play app. The key only needs to reach Google's client, not the app's build tree.
- **Only `play-google.ts` imports npm packages, and only `play-upload` loads it**; the rest of the release tool stays on Node's built-ins (`play-workflow.test.ts` checks it).
  **Why:** `notes`, `latest` and the gates run the tool without an install.
- **One edit per bundle**, phone first, watch after even when the phone failed; a bundle whose versionCode Play has already is only put on its track again.
  **Why:** a problem with the watch keeps the phone's release, and a rerun after a half-done upload doesn't fail on "version code already used".
