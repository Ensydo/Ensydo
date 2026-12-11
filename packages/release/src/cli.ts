#!/usr/bin/env node
/**
 * node packages/release/src/cli.ts <command> …  (Node 24 runs it as it is, no build)
 *
 * Conventional commits (AGENTS.md, Workflow):
 *   check <rev-range>           fails on a commit in the range whose subject doesn't follow them (CI)
 *   check-msg <file>            the same for one message (.githooks/commit-msg)
 *   bump <prev-tag> <rev>       the next version after <prev-tag> for the commits up to <rev>
 *   notes <prev-tag> <rev>      those commits as release notes
 * The release steps (.gitea/workflows/release.yaml, one per job), in a checkout with origin/main and the tags:
 *   version [<commit>]          the commit (default HEAD) and its version; waits for its CI
 *   needed <sha> <context> [--newest] [--affected]
 *                               whether a cached check (motion) has to run: run=true|false; an
 *                               earlier pass carries over when nothing it sees changed (`carry`);
 *                               --newest (main's push-time run) also waits while the land queue
 *                               has tickets, up to an hour (LQyield; env RUNNER: the job's runner);
 *                               --affected runs only what the change can reach (motion-gating.ts):
 *                               scope=all|affected, surfaces=, specs=
 *   ci-carry <sha>              whether ci.yaml's `check` carries over a dev check's pass of check and
 *                               unit on <sha> (its `dev-check` status, ehd0niD0): carried=true|false
 *   android-needed <sha> [--always]
 *                               whether visual.yaml's emulator check runs: run=true|false, why=
 *                               (motion-gating.ts: only when what it sees changed since its last pass)
 *   newest-image                main's newest commit with its image: sha= (the scheduled runs)
 *   tag <sha> <tag>             tags the commit once the gates (e2e, visual) are green
 *   release <sha> <tag>         makes the release <tag> and its text
 *   attach <tag> <file>…        attaches files to the release <tag>
 *   wear <sha> <tag> <build>    whether the release builds the watch app: build=true|false, and why
 *                               (src/wear.ts: only when its code changed since the last one with it),
 *                               and code=<the watch's versionCode> for the phone's build number
 *   play-upload <tag>           uploads the release's App Bundles to Google Play's internal testing
 *                               (src/play.ts; env PLAY_SERVICE_ACCOUNT_B64, without it: skipped)
 *   extension <sha>             publishes apps/extension's builds as the rolling release `extension`
 *   prune [<keep>]              deletes all but the newest <keep> (10) version releases; tags stay
 *   coverage-map <sha> <file>   publishes the e2e coverage map of <sha> as the rolling release
 *                               `e2e-coverage` (coverage-map.yaml; read by dev/affected-specs)
 * A gate's Playwright run (dev/gate.sh, dev/android-smoke.sh; no env needed, GATE_QUARANTINE: another
 * list than apps/web/e2e/quarantine.json):
 *   gate <rc> <full.log> [<rerun.log>]
 *                               the verdict from the logs and the last run's exit <rc>, with the
 *                               quarantine (src/quarantine.ts): rc=, flaky=, quarantined= lines
 * The steps need the env TOKEN (a Gitea token that may write releases and tags; the job's
 * GITHUB_TOKEN) and API (…/api/v1/repos/<owner>/<repo>). Outputs go to $GITHUB_OUTPUT when set.
 * DRY=1 logs the writes instead of making them, to try a step against the real repo:
 *   TOKEN=… API=https://<forge>/api/v1/repos/<owner>/ensydo DRY=1 node packages/release/src/cli.ts release <sha> v0.1.0
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
import { allowed, bump, HELP, notes, subjectOf } from './conventional.ts';
import { Git } from './git.ts';
import { Gitea } from './gitea.ts';
import { ownRunner, yieldToLandings } from './land-queue.ts';
import { releasesOn, type RunLite } from './main-e2e-logic.ts';
import * as gating from './motion-gating.ts';
import * as play from './play.ts';
import * as quarantine from './quarantine.ts';
import * as steps from './steps.ts';
import * as wear from './wear.ts';

const log = (line: string) => console.log(line);

function ctx(): steps.Ctx {
  const { TOKEN, API } = process.env;
  if (!TOKEN || !API) throw new steps.Refused('needs the env TOKEN and API');
  return {
    git: new Git(),
    gitea: new Gitea(API, TOKEN, { dry: !!process.env.DRY, log }),
    output: (k, v) => {
      log(`${k}=${v}`);
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`);
    },
    log,
    sleep: (ms) => setTimeout(ms),
  };
}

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
    case 'notes':
      log(notes(new Git().commits(a[0]!, a[1]!)));
      return 0;
    case 'version':
      // The run checks out its own commit (release.yaml); main is the fetched origin/main.
      await steps.version(ctx(), a[0], {
        main: 'origin/main',
        workflow: process.env.GITHUB_SHA ?? '',
      });
      return 0;
    case 'needed': {
      const c = ctx();
      const newest = a.includes('--newest');
      await steps.needed(c, a[0]!, a[1]!, {
        newest,
        affected: a.includes('--affected'),
        self: process.env.GITHUB_RUN_ID,
        // main's push-time run waits for the land queue first (LQyield); RUNNER (else the jobs
        // API's, ownRunner): its runner's name
        landings: newest
          ? async () =>
              yieldToLandings(c.gitea, {
                log,
                runner:
                  process.env.RUNNER ||
                  (await ownRunner(c.gitea, process.env.GITHUB_RUN_ID, 'needed')) ||
                  undefined,
                // a release ends the wait: its visual gate waits for this push's run
                release: async () =>
                  releasesOn(
                    (
                      await c.gitea.get<{ workflow_runs: RunLite[] | null }>(
                        '/actions/runs?limit=50',
                      )
                    ).workflow_runs ?? [],
                  ),
              })
          : undefined,
      });
      return 0;
    }
    case 'ci-carry':
      await steps.ciCarry(ctx(), a[0]!);
      return 0;
    case 'android-needed':
      await gating.androidNeeded(ctx(), a[0]!, { always: a.includes('--always') });
      return 0;
    case 'newest-image':
      await gating.newestImage(ctx());
      return 0;
    case 'tag':
      await steps.tag(ctx(), a[0]!, a[1]!);
      return 0;
    case 'release':
      await steps.release(ctx(), a[0]!, a[1]!);
      return 0;
    case 'attach':
      await steps.attach(ctx(), a[0]!, a.slice(1));
      return 0;
    case 'wear':
      await wear.step(ctx(), a[0]!, a[1]!, Number(a[2]));
      return 0;
    case 'play-upload': {
      const c = ctx();
      await play.upload(a[0]!, {
        release: (tag) => c.gitea.release(tag),
        key: process.env.PLAY_SERVICE_ACCOUNT_B64,
        edits: async (key) => (await import('./play-google.ts')).googleEdits(key),
        fetchFile: (url, dir, name) => play.download(url, process.env.TOKEN!, dir, name),
        dry: !!process.env.DRY,
        log,
      });
      return 0;
    }
    case 'extension':
      await steps.extension(ctx(), a[0]!);
      return 0;
    case 'coverage-map':
      await steps.coverageMap(ctx(), a[0]!, a[1]!);
      return 0;
    case 'gate': {
      const read = (f?: string) => (f ? readFileSync(f, 'utf8') : null);
      const list = quarantine.load(process.env.GATE_QUARANTINE || undefined);
      const v = quarantine.judge(read(a[1])!, read(a[2]), Number(a[0]), list);
      for (const t of v.flaky) log(`FLAKY: ${t}`);
      for (const t of v.quarantined)
        log(
          `QUARANTINED (red, but doesn't gate; https://app.ensydo.com/t/${list.find((e) => e.test === t)?.task}): ${t}`,
        );
      if (v.note) log(`QUARANTINE: ${v.note}`);
      log(`rc=${v.rc}`);
      log(`flaky=${v.flaky.length}`);
      log(`quarantined=${v.quarantined.length}`);
      return 0;
    }
    case 'prune':
      await steps.prune(ctx(), a[0] ? Number(a[0]) : 10);
      return 0;
    default:
      console.error(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0]);
      return 2;
  }
}

if (import.meta.main) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err instanceof steps.Refused ? err.message : err);
      process.exit(1);
    },
  );
}
