/**
 * Puts a CLI's home on the list of its user's devices, as the apps do for themselves after a sync
 * (`registerDevice`; the CLI doesn't): their other devices then say what it changes. For a test
 * whose other device is the CLI (apps/ios/inspect/inspect.sh).
 *
 *   node apps/cli/dist/listed.mjs <home>
 */
import { registerDevice } from '@ensydo/kernel';
import { withEngine } from '../src/session';

const [home] = process.argv.slice(2);
if (!home) {
  console.error('usage: listed.ts <home>');
  process.exit(1);
}
const written = await withEngine(
  {
    home,
    fetch,
    out: (l) => console.log(l),
    err: (l) => console.error(l),
    password: () => Promise.reject(new Error('not logged in')),
  },
  ({ engine }) => registerDevice(engine, 'CLI'),
);
console.log(written ? 'listed' : 'listed already');
