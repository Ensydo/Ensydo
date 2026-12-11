/**
 * Local writes still under way: `data-saving` on <html> while any is (the edit queue's, a comment
 * draft's). For tests: a reload before they're done can lose what's still being written.
 */
let pending = 0;
/** Waiting for `allSaved` */
const waiters: (() => void)[] = [];
// (Without the DOM's types: the service worker's check sees this file through native/platform.ts.)
const root = () =>
  (
    globalThis as {
      document?: { documentElement: { dataset: Record<string, string | undefined> } };
    }
  ).document?.documentElement ?? null;

/** Marks `work` as a local write until it settles; returns it. */
export function saving<T>(work: Promise<T>): Promise<T> {
  if (!pending++ && root()) root()!.dataset.saving = '';
  const done = () => {
    if (--pending) return;
    if (root()) delete root()!.dataset.saving;
    for (const w of waiters.splice(0)) w();
  };
  work.then(done, done);
  return work;
}

/** Resolves once no local write is under way (at once if none is). */
export function allSaved(): Promise<void> {
  return pending ? new Promise((done) => waiters.push(done)) : Promise.resolve();
}
