import type { ChildProcess } from 'node:child_process';

const running = new Set<ChildProcess>();
// (A run that's over time ends without its `finally`: nothing it started may go on after it.)
process.on('exit', () => {
  for (const c of running) c.kill('SIGKILL');
});

/** Ends with this process at the latest */
export function ours<T extends ChildProcess>(child: T): T {
  running.add(child);
  child.once('exit', () => running.delete(child));
  return child;
}
