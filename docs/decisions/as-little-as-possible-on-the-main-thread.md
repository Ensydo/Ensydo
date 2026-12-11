# As little as possible on the main thread

The main thread is for input and drawing. Anything not needed for the next frame runs elsewhere:
computation in a Web Worker, animations on the compositor, updates scoped to what changed, long
batches split into pieces under ~50 ms, deferrable work after the frame. Main-thread work added to
a hot path (opening a list, ticking, typing, sync arriving, animations) needs a reason why it can't
move. AGENTS.md › UI conventions holds the working rule.

**Why:** the Android app stuttered. Telemetry from a 120 Hz phone showed ~190 long frames a week
while idle (p50 140 ms, p90 300 ms), over half of them Svelte flushing after IndexedDB reads; row
moves dropped frames every time (worst ~100 ms); layout and paint were only 2–16 ms of those
frames. The jank comes from our own JavaScript, not the WebView, so a native rewrite (months, every
feature twice) isn't needed for it: keeping the main thread free is.
