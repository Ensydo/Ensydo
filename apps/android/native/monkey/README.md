# A random user, and the app ended at any moment

Tests of the real native app on an emulator, with a server and the CLI as the account's other device (8nq2R9Xq):

- **`user.py`**: a random user. It does what a person can (opens lists, adds, edits, drags, moves to another list, ticks, undoes, searches, opens sheets, goes back, turns the phone, switches theme and font size, leaves and returns, loses the network) and after every step looks: no crash, no hang, nothing stuck, no empty screen. It keeps its own account of the tasks and compares it with what the CLI reads. The CLI also changes the same tasks meanwhile, as another device would: titles, ticks, comments, subtasks, deleting one, moving them to other lists, and the notes the user is typing in. Two tasks repeat every day: both devices tick them, also the same date while the phone has no network, which must be one finished date, not two or none. What one device moved, or took a tick back of, the other leaves alone until it knows.
- **`killed.py`**: types or changes something, ends the app right after and opens it again. The page, the open task, the typed text and the unsent changes must be there. `ended` is Android ending a background app (`am kill`, its saved state stays); `died` is the process gone with the app in front (`kill -9`, nothing but what was written stays).
- **`together.py`**: another device changes a task's notes while they're being typed in here (xPVCgqqw). Nobody's words may go or come twice, and typing goes on where it was. Nor may half-typed notes, a checklist line, a subtask or a comment go when that device moves the task to another list, a comment both edit lose either's words, or what that device wrote in a copy be deleted for good by Undo here.

`phone.py` is what they use to look and touch, through `Hand.java`, a small helper on the emulator; `run.sh` boots the emulator, signs in to a small account and runs them.

## Running it

By hand: the workflow `native-inspect.yml` with `what` = `monkey`, and `monkey` =

- empty: both
- `killed`, or `killed title notes-died`: all or some of the cases
- `together`, or `together same_line`: two devices in the same notes, all or some of the cases
- `user 4711 20`: the user with that seed, for that many minutes

`run` takes an earlier run's APK and server, so a round takes minutes. What it saw (the log, and where it broke a screenshot, the tree of the screen and the phone's log; `touches.txt` has every touch with its time, what the last look had under it and where the open card stood, and each look at which the card had moved) is the artifact `native-inspect`.

Every night `nightly.yml` runs all the cases (`killed`, `together`) and two users with new seeds.

## When it's red

The log names the seed, the step and the last things done. The same seed makes the same choices while the screens are the same; emulators differ in timing, so try it twice. Find the cause in the app and fix it with a test that fails without the fix: a unit or Compose test where it can show it, else a case in `killed.py`.

A `Missed` in the log is a step the screen had nothing for (no row to tick), not an error.
