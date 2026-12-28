# A random user, and the app ended at any moment

Two tests of the real native app on an emulator, with a server and the CLI as the account's other device (8nq2R9Xq):

- **`user.py`**: a random user. It does what a person can (opens lists, adds, edits, drags, ticks, undoes, searches, opens sheets, goes back, turns the phone, switches theme and font size, leaves and returns, loses the network) and after every step looks: no crash, no hang, nothing stuck, no empty screen. It keeps its own account of the tasks and compares it with what the CLI reads. The CLI also changes the same tasks meanwhile, as another device would: titles, ticks, comments, subtasks, and the notes the user is typing in.
- **`killed.py`**: types or changes something, ends the app right after and opens it again. The page, the open task, the typed text and the unsent changes must be there. `ended` is Android ending a background app (`am kill`, its saved state stays); `died` is the process gone with the app in front (`kill -9`, nothing but what was written stays).

`phone.py` is what both use to look and touch, through `Hand.java`, a small helper on the emulator; `run.sh` boots the emulator, signs in to a small account and runs them.

## Running it

By hand: the workflow `native-inspect.yml` with `what` = `monkey`, and `monkey` =

- empty: both
- `killed`, or `killed title notes-died`: all or some of the cases
- `user 4711 20`: the user with that seed, for that many minutes

`run` takes an earlier run's APK and server, so a round takes minutes. What it saw (the log, and where it broke a screenshot, the tree of the screen and the phone's log) is the artifact `native-inspect`.

Every night `nightly.yml` runs the cases and two users with new seeds.

## When it's red

The log names the seed, the step and the last things done. The same seed makes the same choices while the screens are the same; emulators differ in timing, so try it twice. Find the cause in the app and fix it with a test that fails without the fix: a unit or Compose test where it can show it, else a case in `killed.py`.

A `Missed` in the log is a step the screen had nothing for (no row to tick), not an error.
