/**
 * One animation frame for every measurer that reads the layout and then writes from it (the
 * scroll fades): all of them read first, then all of them write. Each with a frame of its own read
 * after the one before had written, and every read forced a layout of what that write changed
 * (lmpxz4Nw: desktop frame callbacks at 91 % forced layout).
 *
 * `job` reads and returns what it writes (or nothing). A job queued while the frame runs waits for
 * the next one. Returns what takes it off the queue, if it hasn't run.
 */
type Job = () => (() => void) | void;

let queued: Job[] = [];
let frame = 0;

export function readThenWrite(job: Job): () => void {
  queued.push(job);
  frame ||= requestAnimationFrame(flush);
  return () => {
    const i = queued.indexOf(job);
    if (i >= 0) queued.splice(i, 1);
    // (Read already in the frame running now: its write, made stale by whoever cancels, is skipped.)
    else cancelled.add(job);
  };
}
/** Jobs of the frame running now taken off after they read (`readThenWrite`) */
const cancelled = new Set<Job>();

/** Runs what's queued now: the reads, then the writes. (Exported for the tests.) */
export function flush() {
  frame = 0;
  const jobs = queued;
  queued = [];
  const writes: [Job, () => void][] = [];
  cancelled.clear();
  for (const job of jobs) {
    try {
      const write = job();
      if (write) writes.push([job, write]);
    } catch (e) {
      queueMicrotask(() => {
        throw e;
      });
    }
  }
  for (const [job, write] of writes) {
    if (cancelled.has(job)) continue;
    try {
      write();
    } catch (e) {
      queueMicrotask(() => {
        throw e;
      });
    }
  }
  cancelled.clear();
}
