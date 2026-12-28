#!/usr/bin/env node
/**
 * node packages/release/src/cli.ts <command> …  (Node 24 runs it as it is, no build; git only, no env)
 *
 * Conventional commits (AGENTS.md, Workflow):
 *   check <rev-range>           fails on a commit in the range whose subject doesn't follow them (CI)
 *   check-msg <file>            the same for one message (.githooks/commit-msg)
 *   bump <prev-tag> <rev>       the next version after <prev-tag> for the commits up to <rev>
 *   notes <prev-tag> <rev>      those commits as the release text's changes (src/release-notes.ts)
 * GitHub's CI (.github/workflows/ci.yml):
 *   ci-mode                     what `plan` compares, or everything (src/ci-mode.ts; env EVENT, WANT_FULL, …)
 *   pr-gates <base> <head> [--map <file>] [--full]
 *                               what a pull request, merge group or push runs: the affected e2e
 *                               specs and shards, screenshots, motion:check's scope, the emulator
 *                               (src/pr-gates.ts; --push: main's push after the merge queue)
 *   gate-verdict                ci.yml's `gate`: env RESULTS = toJSON(needs), exit 1 unless green
 *   same-tree                   ci.yml's `reuse`: a merge group whose tree its pull request's run
 *                               already passed, main's push whose commit its merge group's run did
 *                               (src/same-tree.ts; env GITHUB_*, GH_TOKEN)
 *   cache-missing               ci.yml's `warm`: which of main's caches (env KEYS) aren't there
 *                               (src/cache-warm.ts; env GITHUB_*, GH_TOKEN)
 *   shard-timings <out> <log>…  what each test took in a full run's gate logs (src/shards.ts)
 *   shard-list <n> <of> <timings> <out> -- <playwright args>
 *                               shard n's tests, packed by those durations, as a --test-list file
 * Feature parity (features/README.md, src/features.ts):
 *   features matrix             the feature × app matrix with the tests tagged for each
 *   features check <base> <head> [--strict]
 *                               what the range changed on one app only (informational for now)
 * A gate's Playwright run (dev/gate.sh, dev/android-smoke.sh; GATE_QUARANTINE: another list than
 * apps/web/e2e/quarantine.json):
 *   gate <rc> <full.log> [<rerun.log>]
 *                               the verdict from the logs and the last run's exit <rc>, with the
 *                               quarantine (src/quarantine.ts): rc=, flaky=, quarantined= lines
 * The release's steps are gh-release.ts's (.github/workflows/release.yml).
 */
import { readFileSync } from 'node:fs';
import { allowed, bump, HELP, subjectOf } from './conventional.ts';
import { changes, NATIVE_ID_FILE, nativeApart } from './release-notes.ts';
import { Git } from './git.ts';
import * as quarantine from './quarantine.ts';

const log = (line: string) => console.log(line);

export async function main(argv: string[]): Promise<number> {
  const [cmd, ...a] = argv;
  switch (cmd) {
    case 'check': {
      const git = new Git();
      const bad = git
        .run('log', '--format=%h %s', a[0]!)
        .split('\n')
        .filter((l) => l && !allowed(l.slice(l.indexOf(' ') + 1)));
      for (const l of bad) console.error(`not a conventional commit: ${l}`);
      if (bad.length) console.error(HELP);
      return bad.length ? 1 : 0;
    }
    case 'check-msg': {
      const subject = subjectOf(readFileSync(a[0]!, 'utf8'));
      if (allowed(subject)) return 0;
      console.error(`not a conventional commit: ${subject}\n${HELP}`);
      return 1;
    }
    case 'bump': {
      const git = new Git();
      log(bump(a[0]!, git.commits(a[0]!, a[1]!)));
      return 0;
    }
    case 'notes': {
      const git = new Git();
      log(changes(git.commits(a[0]!, a[1]!), nativeApart(git.file(a[1]!, NATIVE_ID_FILE))));
      return 0;
    }
    case 'ci-mode':
      return (await import('./ci-mode.ts')).main();
    case 'pr-gates':
      return (await import('./pr-gates.ts')).main(a);
    case 'gate-verdict':
      return (await import('./pr-gates.ts')).verdictMain();
    case 'native-sees':
      return (await import('./native-sees.ts')).main(a);
    case 'same-tree':
      return (await import('./same-tree.ts')).main();
    case 'cache-missing':
      return (await import('./cache-warm.ts')).main();
    case 'shard-timings':
      return (await import('./shards.ts')).timingsMain(a);
    case 'shard-list':
      return (await import('./shards.ts')).listMain(a);
    case 'features':
      return (await import('./features.ts')).main(a);
    case 'gate': {
      const read = (f?: string) => (f ? readFileSync(f, 'utf8') : null);
      const list = quarantine.load(process.env.GATE_QUARANTINE || undefined);
      const v = quarantine.judge(read(a[1])!, read(a[2]), Number(a[0]), list);
      for (const t of v.flaky) log(`FLAKY: ${t}`);
      for (const t of v.quarantined)
        log(
          `QUARANTINED (red, but doesn't gate; task ${list.find((e) => e.test === t)?.task}): ${t}`,
        );
      if (v.note) log(`QUARANTINE: ${v.note}`);
      log(`rc=${v.rc}`);
      log(`flaky=${v.flaky.length}`);
      log(`quarantined=${v.quarantined.length}`);
      return 0;
    }
    default:
      console.error(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0]);
      return 2;
  }
}

if (import.meta.main) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err);
      process.exit(1);
    },
  );
}
