# The native app's emulator smoke is a gate

The native Android app's emulator smoke run (`native-app.yml`: its unit tests, the APK, and sign
in, the list, a task added and ticked, synced with the CLI as a second device) is part of CI's
`gate`. ci.yml's `native` job calls the workflow when the plan finds a change it sees
(`NATIVE_SEES` in `packages/release/src/pr-gates.ts`), on pull requests, in the merge queue and in
full runs. Before, it was a path-filtered workflow of its own that main's ruleset didn't require.

**Why:** a red smoke merged once (task YAFjltcK: sign-in hung on the emulator and the queue merged
it anyway), since nothing required it. A path-filtered workflow can't be a required check (it would
wait forever when it doesn't run), but a job that `gate` needs can be skipped by the plan and still
counts as green, as `android` and `shim` do. It still needs no web build: the called workflow
builds the Rust core, the app and the CLI only.
