import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The GitHub workflows (.github/workflows, 2u0dGGQX) run on the public repo, where anyone's pull
// request can start them: these rules are what keeps them safe. Read as text, like
// play-workflow.test.ts: no YAML parser in this package.

const dir = new URL('../../../.github/workflows/', import.meta.url);
const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
const read = (f: string) => readFileSync(new URL(f, dir), 'utf8');

/** GitHub-hosted runner labels (docs.github.com, "GitHub-hosted runners"). */
const HOSTED = new Set([
  'ubuntu-latest',
  'ubuntu-24.04',
  'ubuntu-22.04',
  'ubuntu-24.04-arm',
  'ubuntu-22.04-arm',
  'macos-latest',
  'macos-26',
  'macos-15',
  'macos-14',
  'windows-latest',
  'windows-2025',
  'windows-2022',
]);

/** The events a workflow's `on:` names (a word, a list, or keys). */
export function triggers(code: string): string[] {
  const m = /^on:(.*)\n((?: {2}.*\n|[ \t]*\n)*)/m.exec(code);
  if (!m) return [];
  const inline = m[1]!.trim();
  if (inline)
    return inline
      .replace(/[[\]]/g, '')
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t);
  return [...m[2]!.matchAll(/^ {2}([\w-]+):/gm)].map((x) => x[1]!);
}

/**
 * The release workflow's triggers (P0eiKjae): only a maintainer's Run workflow and the clock, never
 * a push or a pull request, so no stranger's code runs where its secrets are.
 */
const RELEASE_TRIGGERS = new Set(['schedule', 'workflow_dispatch']);
const SECRETS = /\$\{\{[^}]*\bsecrets\b/;
/**
 * The one secret public CI may read: public-check's patterns of the private setup, which can't be
 * in the tree (public-check.ts). A fork's pull request gets it empty; nothing prints it.
 */
const PUBLIC_SECRET = /\$\{\{\s*secrets\.PUBLIC_CHECK_PATTERNS\s*\}\}/g;
const WRITE = /:\s*write\b/;

/** Runs dependencies' code: a whole install, Gradle, or a package fetched to run. */
const BUILD =
  /\bgradlew\b|\bpnpm (?:install|i)\b(?![^\n]*--filter)|\bpnpm dlx\b|\bnpm (?:ci|install|i|exec)\b|\bnpx\b/;
/** An install of one workspace package and what it needs. */
const FILTERED_INSTALL = /\bpnpm (?:install|i)\b[^\n]*--filter/;
/** A signing key: the Android keystores, the Ensydo Bot's key. */
const SIGNING_KEY = /secrets\.\w*(?:KEYSTORE|PRIVATE_KEY)/;

/** The jobs of a workflow (without comments), each from its key on. */
const jobsOf = (code: string) =>
  code
    .slice(code.search(/^jobs:\n/m))
    .split(/\n(?= {2}[\w-]+:(?:\s+#.*)?\n)/)
    .slice(1);

/** The one workflow that may hold secrets (P0eiKjae); every other one keeps the strict rules. */
const RELEASE_FILE = 'release.yml';

/**
 * The image mirror (T8Da0JOu): its copy job may write packages (GITHUB_TOKEN, no secret), as nothing
 * but a push, the clock or a maintainer starts it: never a pull request, so no stranger's code.
 */
const MIRROR_FILE = 'mirror.yml';
const MIRROR_TRIGGERS = new Set(['push', 'schedule', 'workflow_dispatch']);

/** What breaks the rules in one workflow's text; empty when it keeps them. */
function problems(text: string, file = ''): string[] {
  const out: string[] = [];
  const code = text.replace(/^\s*#.*$/gm, '');
  const on = triggers(code);
  const release =
    file === RELEASE_FILE && on.length > 0 && on.every((t) => RELEASE_TRIGGERS.has(t));
  const mirror = file === MIRROR_FILE && on.length > 0 && on.every((t) => MIRROR_TRIGGERS.has(t));
  if (/^\s*secrets:\s*inherit/m.test(code)) out.push('uses secrets');
  if (mirror) {
    // Only `packages: write`, only in a job, never next to a build; no secret at all.
    if (SECRETS.test(code)) out.push('uses secrets');
    const head = code.slice(0, code.search(/^jobs:\n/m));
    if (WRITE.test(head)) out.push('a write permission for the whole workflow');
    for (const job of jobsOf(code)) {
      const name = job.trim().split(':')[0];
      const writes = [...job.matchAll(/^\s*([\w-]+):\s*write\b/gm)].map((m) => m[1]);
      if (writes.some((w) => w !== 'packages'))
        out.push(`job ${name}: a write permission other than packages`);
      if (writes.length && (BUILD.test(job) || FILTERED_INSTALL.test(job)))
        out.push(`job ${name}: a write permission next to a build`);
    }
  } else if (!release) {
    // Signing keys, tokens: none of it belongs in public CI. Not even GITHUB_TOKEN by
    // name: actions/checkout uses the job's read-only token by itself.
    if (SECRETS.test(code.replace(PUBLIC_SECRET, ''))) out.push('uses secrets');
    if (WRITE.test(code)) out.push('asks for a write permission');
  } else {
    // The release: secrets and write permissions only in jobs of the `release` environment, which
    // only main may use (its deployment branch rule), never for the whole workflow.
    const head = code.slice(0, code.search(/^jobs:\n/m));
    if (SECRETS.test(head) || WRITE.test(head))
      out.push('secrets or a write permission for the whole workflow');
    for (const job of jobsOf(code)) {
      const name = job.trim().split(':')[0];
      if ((SECRETS.test(job) || WRITE.test(job)) && !/^ {4}environment: release$/m.test(job))
        out.push(`job ${name}: secrets or a write permission outside the release environment`);
      // A build runs every dependency's code (an install, Gradle): no secret and no write
      // permission next to it, so a bad package can't take a key or change the release. The keys
      // are used apart (`android-sign`), the files attached apart (`attach`). An install of one
      // package's own tools (`--filter`) may hold the secret that tool needs, never a signing key
      // or a write permission.
      if (BUILD.test(job) && (SECRETS.test(job) || WRITE.test(job)))
        out.push(`job ${name}: secrets or a write permission next to a build`);
      else if (FILTERED_INSTALL.test(job) && (SIGNING_KEY.test(job) || WRITE.test(job)))
        out.push(`job ${name}: a signing key or a write permission next to an install`);
    }
  }
  // These run a fork's pull request with the base repo's token and secrets. Any mention: `on:`
  // takes a key, a word or a list.
  if (/\b(pull_request_target|workflow_run)\b/.test(code))
    out.push('pull_request_target or workflow_run trigger');
  if (!/^permissions:\n {2}contents: read\n(?! )/m.test(code))
    out.push('no top-level `permissions: contents: read` (and nothing more)');
  // GitHub's own runners only, by their exact labels: a self-hosted one (whatever it's called)
  // would run strangers' code at home.
  for (const [, label = ''] of code.matchAll(/^\s*runs-on:\s*(.*)$/gm))
    if (!HOSTED.has(label.trim())) out.push(`runs-on ${label.trim()}: not a GitHub-hosted runner`);
  // A tag can be moved to other code; a commit can't. This repo's own actions (.github/actions)
  // and workflows (a job that calls one) are the run's own commit.
  for (const [, action = ''] of code.matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)/gm))
    if (
      !/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$|^\.\/\.github\/(actions\/[\w-]+|workflows\/[\w-]+\.yml)$/.test(
        action,
      )
    )
      out.push(`uses ${action}: not pinned to a commit`);
  // Script injection: an expression inside a run block is pasted into the shell as code (a
  // branch name, a title), in a shell comment too (a newline ends it). Values go through env:,
  // the shell reads them as variables. On the text with its comments.
  for (const [, , line = '', block = ''] of text.matchAll(
    /^( *)(?:-\s+)?run:\s*[|>]?[-+]?(.*)\n((?:\1 {2,}.*\n|\s*\n)*)/gm,
  ))
    if ((line + block).includes('${{'))
      out.push(`an expression in a run block: ${line || block.trim().split('\n')[0]}`);
  // Every job ends: a hung one would otherwise hold a runner for 6 hours. A job that calls one of
  // this repo's workflows takes none (GitHub refuses it there): the called workflow's jobs carry
  // theirs, which this checks in that file.
  const jobs = jobsOf(code);
  if (!jobs.length) out.push('no jobs');
  for (const job of jobs) {
    if (!/^ {4}timeout-minutes:/m.test(job) && !/^ {4}uses: \.\/\.github\/workflows\//m.test(job))
      out.push(`job ${job.trim().split(':')[0]}: no timeout-minutes`);
    // A test run with a limit of its own (LIMIT, `timeout 30m`) ends before its job does: a job at its
    // limit is cancelled, without the log and the uploads that say what hung.
    const limit = Number(/^ {4}timeout-minutes: (\d+)$/m.exec(job)?.[1]);
    for (const [, min] of job.matchAll(/(?:^ +LIMIT: |\btimeout )(\d+)(?:m\b|$)/gm))
      if (Number(min) > limit - 5)
        out.push(`job ${job.trim().split(':')[0]}: a limit of ${min} min in one of ${limit}`);
  }
  return out;
}

describe('the GitHub workflows (2u0dGGQX)', () => {
  it('are there: CI, the Android unit tests, the native app, its inspection and its search by meaning measured, the nightlies, our ONNX Runtime and its weekly advisory check, Rust, the API suite, a branch image, the iOS app and its inspection, the image mirror', () => {
    expect(files.sort()).toEqual([
      'android-unit.yml',
      'api.yml',
      'ci.yml',
      'image.yml',
      'ios-inspect.yml',
      'ios.yml',
      'mirror.yml',
      'native-app.yml',
      'native-inspect.yml',
      'native-meaning-measure.yml',
      'next-quick.yml',
      'nightly.yml',
      'onnxruntime-advisories.yml',
      'onnxruntime.yml',
      'perf.yml',
      'release.yml',
      'rust.yml',
    ]);
  });

  for (const f of files)
    it(`${f} keeps the public-repo rules`, () => {
      expect(problems(read(f), f)).toEqual([]);
    });

  it('CI builds the macOS app and runs the e2e specs and motion:check in the shards its plan picked', () => {
    const ci = read('ci.yml');
    expect(ci).toMatch(/^ {2}desktop-mac:\n(?: {4}.*\n|\n)*? {4}runs-on: macos-latest$/m);
    expect(ci).toMatch(/pnpm --filter @ensydo\/desktop mac /);
    expect(ci).toMatch(/shard: \$\{\{ fromJSON\(needs\.plan\.outputs\.e2e_shards\) \}\}/);
    expect(ci).toMatch(/shard: \$\{\{ fromJSON\(needs\.plan\.outputs\.motion_shards\) \}\}/);
    expect(ci.match(/--shard="\$SHARD\/\$SHARDS"/g)).toHaveLength(2);
    expect(ci).toMatch(/node packages\/release\/src\/cli\.ts pr-gates /);
  });

  // bCYc3fwG: main's ruleset requires `gate` alone, on pull requests and in the merge queue.
  it('CI runs for the merge queue, and `gate` waits for every part that gates', () => {
    const ci = read('ci.yml');
    expect(ci).toMatch(/^ {2}merge_group:$/m);
    expect(ci).toMatch(/^ {2}pull_request:$/m);
    const jobs = [...ci.slice(ci.search(/^jobs:$/m)).matchAll(/^ {2}([\w-]+):(?:\s+#.*)?$/gm)].map(
      (m) => m[1]!,
    );
    const needs = [
      .../^ {2}gate:\n {4}needs:\n((?: {6}- [\w-]+\n)+)/m.exec(ci)![1]!.matchAll(/- ([\w-]+)/g),
    ].map((m) => m[1]!);
    // The nightly's own parts gate nothing (a red one is a task to file).
    const nightly = [
      'perf',
      'releases',
      'server-cache',
      'coverage-image',
      'coverage',
      'coverage-map',
      'timings',
    ];
    expect(jobs).toEqual(expect.arrayContaining([...nightly, 'gate', 'e2e', 'check']));
    // desktop-mac is off until the maintainer turns it on.
    const notYet = ['desktop-mac'];
    expect(jobs).toEqual(expect.arrayContaining(notYet));
    // main's cache warm-up checks nothing (A0PReBJ8).
    const warm = ['warm-missing', 'warm', 'warm-native', 'warm-pnpm', 'warm-pnpm-site'];
    expect(jobs).toEqual(expect.arrayContaining(warm));
    expect(needs.sort()).toEqual(
      jobs.filter((j) => j !== 'gate' && ![...nightly, ...notYet, ...warm].includes(j)).sort(),
    );
    expect(ci).toMatch(
      /^ {2}gate:\n(?: {4}.*\n)*? {4}if: \$\{\{ always\(\) && inputs\.only != 'android' \}\}$/m,
    );
  });

  // cnQ53ipW: `next`'s pushes get a lighter run, which must never count as main's gate.
  it('every Gradle build asks the copy of Maven Central first, which answers runners 429', () => {
    const unit = new URL('../../../apps/android/scripts/unit-tests.sh', import.meta.url);
    const builds = [...files.map(read), readFileSync(unit, 'utf8')]
      .flatMap((code) => code.split('\n'))
      .filter((l) => /\/gradlew (?:-p|--)/.test(l));
    expect(builds.length).toBeGreaterThan(8);
    expect(builds.filter((l) => !/maven-central-mirror\.gradle/.test(l))).toEqual([]);
  });

  // Robolectric downloads outside Gradle's repositories and asks once: a 429 is a red test class (5Pc6Ajlu).
  it("Robolectric's Android jars come from the copy too", () => {
    const init = new URL('../../../apps/android/maven-central-mirror.gradle', import.meta.url);
    expect(readFileSync(init, 'utf8')).toMatch(
      /^\s*systemProperty 'robolectric\.dependency\.repo\.url', copyUrl\b/m,
    );
  });

  it('the native unit tests get the real core, else the tests that use it are skipped', () => {
    const native = read('native-app.yml');
    const host = '"$RUNNER_TEMP/rust-core/host';
    expect(native).toContain(`strip --strip-debug -o ${host}/libensydo_core_uniffi.so"`);
    const units = native.split('\n').filter((l) => /^\s*g=\(.*\.\/gradlew /.test(l));
    expect(units).toHaveLength(1);
    // Out of memory it ends with an error instead of hanging the machine (dev/mem-limit.sh).
    expect(units[0]).toContain('g=("$GITHUB_WORKSPACE/dev/mem-limit.sh" ./gradlew ');
    expect(units[0]).toContain(`-PrustLib=${host}"`);
  });

  // gDc9Y7II: what Gradle keeps from compiling and lint, beside three test processes, was more than the machine has.
  it('the native unit tests run in a small Gradle of their own, after everything is built', () => {
    const native = read('native-app.yml');
    const lines = native
      .split('\n')
      .filter((l) => /^\s*("\$\{g\[@\]\}"|build\+?=)/.test(l) || /build\+=/.test(l));
    const tests = lines.filter((l) => /UnitTest\b|verifyRoborazzi/.test(l));
    expect(tests).toHaveLength(1);
    expect(tests[0]).toBe(lines.at(-1));
    expect(tests[0]).toContain('-Dorg.gradle.jvmargs="-Xmx2g ');
    expect(tests[0]).not.toMatch(/compile|lint|assemble|build\[@\]/);
    // A task compiled by the second would bring the first's memory back.
    expect(lines.join('\n')).toMatch(
      /build=\(.*:compileDebugUnitTestSources .*:compilePlayReleaseUnitTestSources .*:compileFossReleaseUnitTestSources /,
    );
  });

  it('next’s run is lighter and can’t stand in for `gate`', () => {
    const code = read('ci.yml').replace(/^\s*#.*$/gm, '');
    const job = (name: string) => jobsOf(code).find((j) => j.startsWith(`  ${name}:`)) ?? '';
    expect(code).toMatch(/^ {2}push:\n {4}branches:\n {6}- main\n {6}- next\n {2}pull_request:$/m);
    // Pull requests to main only, so the gate's own triggers stay what they were.
    expect(code).toMatch(/^ {2}pull_request:\n.*\n {4}branches:\n {6}- main\n {2}merge_group:$/m);
    // A required check counts by name and commit.
    expect(job('gate')).toMatch(
      /^ {4}name: \$\{\{ github\.event_name == 'push' && github\.ref == 'refs\/heads\/next' && 'next' \|\| 'gate' \}\}$/m,
    );
    // The light plan is for next's pushes alone.
    expect(code.match(/--next\b/g)).toHaveLength(1);
    expect(job('plan')).toMatch(
      /if \[ "\$EVENT" = push \]; then\n +if \[ "\$GITHUB_REF" = refs\/heads\/next \]; then flags\+=\(--next\); else flags\+=\(--push\); fi\n +fi$/m,
    );
    // Waiting pushes collapse into the newest; none is cancelled while it runs.
    expect(code).toMatch(
      /^ {2}group: ci-\$\{\{ .* \|\| github\.event_name == 'push' && github\.ref == 'refs\/heads\/next' && 'next' \|\| github\.run_id \}\}\n {2}cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}$/m,
    );
    // With the release APK on the emulator there too: R8 broke the task card on next once, unseen.
    expect(job('native')).not.toMatch(/^ {4}with:/m);
    const native = read('native-app.yml');
    for (const name of ['apk', 'server', 'smoke', 'smoke-attachments', 'smoke-words'])
      expect(
        jobsOf(native).find((j) => j.startsWith(`  ${name}:`)),
        name,
      ).toMatch(/^ {4}if: \$\{\{ !inputs\.warm(?: && !inputs\.parts)? \}\}$/m);
    // Its failures count (only `warm`'s don't).
    expect(native.match(/continue-on-error: .*/g)).toEqual([
      'continue-on-error: ${{ inputs.warm == true }}',
    ]);
  });

  // 5Pc6Ajlu: a checkout's silent connection hung for its step's 5 minutes, without a second try.
  it('git gives up on a silent connection in time for a third try of the checkout', () => {
    for (const f of ['ci.yml', 'native-app.yml', 'android-unit.yml', 'rust.yml', 'api.yml']) {
      const code = read(f);
      expect(code, f).toMatch(/^env:\n {2}GIT_HTTP_LOW_SPEED_LIMIT: '500000'$/m);
      const seconds = Number(/^ {2}GIT_HTTP_LOW_SPEED_TIME: '(\d+)'$/m.exec(code)?.[1]);
      // actions/checkout waits 10 to 20 s between its three tries.
      expect(3 * seconds + 2 * 20, f).toBeLessThan(5 * 60);
      expect(seconds, f).toBeGreaterThan(0);
    }
  });

  // 5Pc6Ajlu: main's warm run hid five red runs of the native unit tests.
  it('a warm run names the native unit tests that failed', () => {
    const native = read('native-app.yml');
    const step =
      /^ {6}- name: Say that the tests failed\n([\s\S]*?)(?=\n\n)/m.exec(native)?.[1] ?? '';
    expect(step).toMatch(/^ {8}if: inputs\.warm && steps\.build\.outcome == 'failure'$/m);
    const script = (step.split('run: |\n')[1] ?? '').replace(/^ {10}/gm, '');
    const dir = mkdtempSync(join(tmpdir(), 'warm-'));
    const run = () =>
      execFileSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
        cwd: dir,
        env: { ...process.env, GITHUB_STEP_SUMMARY: join(dir, 'summary.md') },
        encoding: 'utf8',
      });
    try {
      expect(run()).toMatch(/^::warning title=[^:]+::0 failed tests\. /);
      const results = join(dir, 'app/build/test-results/testPlayReleaseUnitTest');
      mkdirSync(results, { recursive: true });
      writeFileSync(
        join(results, 'TEST-a.B.xml'),
        '<testsuite>\n  <testcase name="fine" classname="a.B" time="1"/>\n' +
          '  <testcase name="slow one" classname="a.B" time="1">\n    <failure message="x">y</failure>\n  </testcase>\n</testsuite>\n',
      );
      expect(run()).toContain('::1 failed tests, first: a.B > slow one. ');
      expect(readFileSync(join(dir, 'summary.md'), 'utf8')).toContain('- `a.B > slow one`');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // ZybIBs80: the Rust server's API suite fails its job; the e2e on the image (the kernel's
  // build) restarts the servers once to check the data survives (rNnIhgCz).
  // Vitest ignores the flag for a project that sets its own `exclude` (the web app's `node`): the
  // nightly's fuzz job ran the slow backup tests it meant to leave out, until its time was up.
  it('no Vitest run leaves files out with --exclude, which projects ignore', () => {
    const runs = files
      .flatMap((f) => read(f).split('\n'))
      .filter((l) => !/^\s*#/.test(l) && /\bvitest\b/.test(l));
    expect(runs.length).toBeGreaterThan(0);
    expect(runs.filter((l) => /--exclude\b/.test(l))).toEqual([]);
  });

  it('the API suite fails its job, and e2e checks the data across a restart', () => {
    const job = (code: string, name: string) =>
      jobsOf(code.replace(/^\s*#.*$/gm, '')).find((j) => j.startsWith(`  ${name}:`)) ?? '';
    const e2e = job(read('ci.yml'), 'e2e');
    expect(e2e).toMatch(/E2E_RESTART_PHASE=before/);
    expect(e2e).toMatch(/E2E_RESTART_PHASE=after/);
    const api = job(read('api.yml'), 'api');
    expect(api).toMatch(/test:api/);
    expect(api).not.toMatch(/continue-on-error/);
  });

  // krdx8s1t: a merge group whose tree its pull request's run passed runs nothing else; every job
  // that would otherwise start right away waits for `reuse` and skips on its run.
  // A0PReBJ8: main's push the same, when its merge group's run passed the commit.
  it('a merge group skips when its pull request already passed the same files', () => {
    const code = read('ci.yml').replace(/^\s*#.*$/gm, '');
    const job = (name: string) => jobsOf(code).find((j) => j.startsWith(`  ${name}:`)) ?? '';
    // reuse itself never skips (a skipped job skips every job below it without a status check in
    // its `if:`): only its steps are for merge groups and main's pushes.
    expect(job('reuse')).not.toMatch(/^ {4}if:/m);
    const steps = job('reuse')
      .split(/^ {6}- /m)
      .slice(1);
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps)
      expect(step).toMatch(
        /^ {8}if: github\.event_name == 'merge_group' \|\| github\.event_name == 'push'$/m,
      );
    for (const j of jobsOf(code)) {
      const name = j.trim().split(':')[0]!;
      if (/^ {4}needs:/m.test(j) || name === 'reuse') continue;
      throw new Error(`job ${name} starts without waiting for reuse`);
    }
    for (const name of [
      'plan',
      'check',
      'test-web',
      'test-rest',
      'site',
      'image-server',
      'image-web',
      'image-site',
      'image',
      'kernel',
      'desktop-e2e',
    ])
      expect(job(name), name).toMatch(
        // (desktop-e2e builds on kernel's WASM, image on its two parts; they wait for reuse
        // themselves.)
        /^ {4}needs: (?:reuse|\[reuse, kernel\]|\[reuse, image-server, image-web\])\n {4}if: \$\{\{ !cancelled\(\) && needs\.reuse\.outputs\.pr_run == '' && !github\.event\.pull_request\.draft(?: && inputs\.only != 'android')? \}\}$/m,
      );
    // Only a green pull request run leaves its tree's marker, and only a green run of everything
    // its commit's (xDzlhfj8), as gate's last steps.
    const gate = job('gate');
    const gateSteps = gate.split(/^ {6}- /m);
    const verdictAt = gateSteps.findIndex((s) => s.includes('gate-verdict'));
    const marks = gateSteps.flatMap((s, i) => (s.includes('upload-artifact') ? [i] : []));
    expect(marks).toHaveLength(2);
    expect(verdictAt).toBeGreaterThan(0);
    expect(verdictAt).toBeLessThan(marks[0]!);
    expect(gateSteps[marks[0]!]).toMatch(/^ {8}if: github\.event_name == 'pull_request'$/m);
    expect(gateSteps[marks[0]!]).toMatch(/name: ci-pass-\$\{\{ steps\.tree\.outputs\.tree \}\}$/m);
    expect(gateSteps[marks[1]!]).toMatch(
      /^ {8}if: github\.event_name == 'workflow_dispatch' && needs\.plan\.outputs\.full == 'true' && inputs\.only == 'all' && inputs\.android_grep == '' && inputs\.android_repeat == '1'$/m,
    );
    expect(gateSteps[marks[1]!]).toMatch(/name: ci-full-pass-\$\{\{ github\.sha \}\}$/m);
    expect(gateSteps[marks[1]!]).toMatch(/retention-days: 1$/m);
    // An emulator test picked or repeated by hand runs, whatever the diff reaches (only a dispatch
    // has these inputs: on a push `android_repeat` is empty, not '1').
    expect(job('android')).toContain(
      "    if: needs.plan.outputs.android == 'true' || github.event_name == 'workflow_dispatch' && (inputs.only == 'android' || inputs.android_grep != '' || inputs.android_repeat != '1')\n",
    );
    // A branch's run by hand picks its tests by its diff unless asked for everything (ci-mode.ts).
    expect(read('ci.yml')).toMatch(
      /^ {6}full:\n {8}description: .*\n {8}type: boolean\n {8}default: false$/m,
    );
    // A draft runs nothing, so gate is red on it before its verdict could pass it.
    expect(gate).toMatch(/- name: Not a draft\n {8}if: github\.event\.pull_request\.draft\n/);
    expect(gate.indexOf('Not a draft')).toBeLessThan(gate.indexOf('gate-verdict'));
  });

  // Stacked pull requests open as drafts: CI runs when they're marked ready, not before.
  it('a draft pull request runs no CI until it is marked ready', () => {
    for (const file of files) {
      const code = read(file).replace(/^\s*#.*$/gm, '');
      if (!/^ {2}pull_request:/m.test(code)) continue;
      expect(code, file).toMatch(
        /^ {2}pull_request:\n {4}types: \[opened, synchronize, reopened, ready_for_review\]$/m,
      );
      // Each job that starts the run (no `needs`) skips on a draft, or is ci.yml's `reuse`, whose
      // steps skip on pull requests anyway, or android-unit's equivalent.
      for (const j of jobsOf(code)) {
        const name = j.trim().split(':')[0]!;
        if (/^ {4}needs:/m.test(j) || name === 'reuse') continue;
        expect(j, `${file} ${name}`).toMatch(/^ {4}if: .*!github\.event\.pull_request\.draft/m);
      }
    }
  });

  // xyA6HA0a: the web app's tests run in shards with their floors off; their
  // floors apply to the merged reports, so a floor in vitest.config.ts that the shards don't turn
  // off would fail every shard, and one test-coverage doesn't merge would go unchecked.
  it('sharded unit tests keep their coverage floors, on the merged reports', () => {
    const code = read('ci.yml').replace(/^\s*#.*$/gm, '');
    const job = (name: string) => jobsOf(code).find((j) => j.startsWith(`  ${name}:`)) ?? '';
    const merge = job('test-coverage');
    expect(merge).toMatch(/^ {4}needs: \[test-web\]$/m);
    // No `if:`: it skips with a red shard (gate counts that as red), never runs past one.
    expect(merge).not.toMatch(/^ {4}if:/m);
    // The test jobs restore check's pnpm store (warmed on main under that key), in its container.
    const key = (j: string) => /^ {10}key: (pnpm-.*)$/m.exec(job(j))?.[1];
    const image = (j: string) => /^ {6}image: (node:.*)$/m.exec(job(j))?.[1];
    for (const j of ['test-web', 'test-rest', 'test-coverage']) {
      expect(key(j), j).toBe(key('check'));
      expect(image(j), j).toBe(image('check'));
      expect(job(j), j).toMatch(/uses: actions\/cache\/restore@/);
    }
    for (const app of ['web']) {
      const config = readFileSync(
        new URL(`../../../apps/${app}/vitest.config.ts`, import.meta.url),
        'utf8',
      );
      const floors = /thresholds: \{([^}]*)\}/.exec(config)![1]!.match(/\w+(?=:)/g)!;
      const shard = job(`test-${app}`);
      expect(shard).toMatch(/--shard="\$SHARD\/2"/);
      expect(shard).toMatch(/--reporter=blob --outputFile\.blob="blob-report\/\$SHARD\.json"/);
      for (const f of floors)
        expect(shard, `${app} ${f}`).toContain(`--coverage.thresholds.${f}=0`);
      expect(shard).toMatch(new RegExp(`name: blob-${app}-\\$\\{\\{ matrix\\.shard \\}\\}`));
      expect(merge).toContain(`pattern: blob-${app}-*\n          path: apps/${app}/blob-report\n`);
      expect(merge).toMatch(
        new RegExp(
          `working-directory: apps/${app}\\n(?: {8}.*\\n)*? {10}pnpm exec vitest run --merge-reports=blob-report --coverage`,
        ),
      );
    }
  });

  // aR7xX5FE: reuse vouches for the files, not the commits: the queue's rebase sets a new committer
  // that no pull request run saw. reuse itself checks the group's (and the push's) authors and
  // committers, every time, so a hit fails it and gate, also when every other job skips.
  it('a reused merge group still checks its own commits’ metadata', () => {
    const code = read('ci.yml').replace(/^\s*#.*$/gm, '');
    const reuse = jobsOf(code).find((j) => j.startsWith('  reuse:')) ?? '';
    const step = reuse.split(/^ {6}- /m).find((s) => s.includes('public-check.ts --commits'));
    expect(step).toBeTruthy();
    expect(step).not.toMatch(/steps\.same|pr_run/);
    expect(step).toMatch(/^ {10}BASE: \$\{\{ github\.event\.merge_group\.base_sha \}\}$/m);
    expect(step).toMatch(/^ {10}HEAD: \$\{\{ github\.event\.merge_group\.head_sha \}\}$/m);
    expect(step).toMatch(/range="\$BASE\.\.\$HEAD"/);
    expect(step).toMatch(/^ {10}BEFORE: \$\{\{ github\.event\.before \}\}$/m);
    expect(step).toMatch(/range="\$BEFORE\.\.\$GITHUB_SHA"/);
    expect(step).toMatch(
      /^ {8}if: github\.event_name == 'merge_group' \|\| github\.event_name == 'push'$/m,
    );
    // A hit must fail the job, and with it gate.
    expect(reuse).not.toMatch(/continue-on-error/);
    expect(step).toMatch(
      /^ {10}PUBLIC_CHECK_PATTERNS: \$\{\{ secrets\.PUBLIC_CHECK_PATTERNS \}\}$/m,
    );
    expect(step).toMatch(/node packages\/release\/src\/public-check\.ts --commits "\$range"$/m);
    // The range's base must be in the checkout.
    expect(reuse).toMatch(/uses: actions\/checkout@.*\n {8}with:\n {10}fetch-depth: 0$/m);
  });

  // A0PReBJ8: a skipped push still writes the caches pull requests read from main, under the keys
  // the jobs read them by, and only on a skipped push (other refs' caches nothing reads again).
  it('main’s skipped push warms the caches pull requests read, under their keys', () => {
    const code = read('ci.yml').replace(/^\s*#.*$/gm, '');
    const job = (name: string) => jobsOf(code).find((j) => j.startsWith(`  ${name}:`)) ?? '';
    expect(job('warm-missing')).toMatch(
      /^ {4}needs: reuse\n {4}if: github\.event_name == 'push' && github\.ref == 'refs\/heads\/main' && needs\.reuse\.outputs\.pr_run != ''$/m,
    );
    for (const [warm, of] of [
      ['warm-pnpm', 'check'],
      ['warm-pnpm-site', 'site'],
    ] as const) {
      const key = (j: string) => /^ {10}key: (pnpm-.*)$/m.exec(job(j))?.[1];
      expect(key(warm), warm).toBeTruthy();
      expect(key(warm), warm).toBe(key(of));
      const container = (j: string) => /^ {6}image: (.*)$/m.exec(job(j))?.[1];
      expect(container(warm), warm).toBe(container(of));
      expect(job(warm)).toMatch(
        /^ {4}needs: warm-missing\n {4}if: needs\.warm-missing\.outputs\.pnpm(?:_site)? == 'true'$/m,
      );
    }
    // None waits for `warm`'s 16 min of image builds: a release waits for the whole run (5Pc6Ajlu).
    expect(job('warm-native')).toMatch(
      /^ {4}needs: warm-missing\n {4}if: needs\.warm-missing\.outputs\.native == 'true'$/m,
    );
    expect(job('warm')).toMatch(/^ {4}needs: warm-missing$/m);
    expect(code).not.toMatch(/needs: warm$|needs\.warm\./m);
    // What the others read is an output of `warm-missing`.
    const outputs = /^ {4}outputs:\n((?: {6}.*\n)+)/m.exec(job('warm-missing'))?.[1] ?? '';
    for (const line of [
      'sources: ${{ steps.keys.outputs.sources }}',
      'app_key: ${{ steps.keys.outputs.app }}',
      'site_key: ${{ steps.keys.outputs.site }}',
      'app: ${{ steps.missing.outputs.app }}',
      'site: ${{ steps.missing.outputs.site }}',
    ])
      expect(outputs).toContain(`      ${line}\n`);
    expect(job('warm')).toMatch(
      /^ {4}if: needs\.warm-missing\.outputs\.app == 'true' \|\| needs\.warm-missing\.outputs\.site == 'true'$/m,
    );
    for (const [, name] of code.matchAll(/needs\.warm-missing\.outputs\.(\w+)/g))
      expect(outputs, name).toContain(`      ${name}: \${{ steps.`);
    // The keys `warm-missing` looks up are those keys.
    expect(job('warm-missing')).toMatch(/echo "pnpm pnpm-\$LOCK"/);
    expect(job('warm-missing')).toMatch(/echo "pnpm_site pnpm-site-\$LOCK"/);
    expect(job('warm-missing')).toMatch(/LOCK: \$\{\{ hashFiles\('pnpm-lock\.yaml'\) \}\}/);
    // The build caches it writes are those the image's jobs read.
    for (const [scope, of] of [
      ['app', 'image-web'],
      ['site', 'image-site'],
    ] as const) {
      expect(job(of), of).toContain(`cache-from: type=gha,scope=${scope}\n`);
      expect(job('warm')).toContain(`cache-to: type=gha,scope=${scope},mode=max\n`);
    }
    // The server's Docker build is the release's (its shipping profile); CI builds it on the
    // runner (.github/actions/server), whose dependency cache `warm` saves too.
    for (const of of ['warm', 'server-cache'])
      expect(job(of), of).toContain('cache-to: type=gha,scope=server,mode=max\n');
    expect(read('release.yml')).toContain('type=gha,scope=server\n');
    for (const of of ['image-server', 'warm'])
      expect(job(of), of).toMatch(/^ {8}uses: \.\/\.github\/actions\/server$/m);
    expect(job('warm')).toMatch(
      /uses: \.\/\.github\/actions\/server\n {8}with:\n {10}save: 'true'$/m,
    );
    // The image's parts are put together as named contexts.
    expect(job('image-web')).toMatch(/^ {10}target: web-out$/m);
    expect(job('image')).toMatch(/server-out=.*\n.*web-out=/);
    for (const name of ['warm-missing', 'warm', 'warm-pnpm', 'warm-pnpm-site'])
      expect(job(name), name).toMatch(/^ {4}continue-on-error: true$/m);
  });

  // Every image and the native smoke runs need it: a stalled mirror would hold them all up (5Pc6Ajlu).
  it("the server's build installs nothing from apt", () => {
    const action = readFileSync(new URL('../actions/server/action.yml', dir), 'utf8');
    const code = action.replace(/^\s*#.*$/gm, '');
    expect(code).not.toMatch(/\bapt(?:-get)?\b/);
    // Named before the cache, whose key it's part of; without it cargo looks for musl-gcc.
    expect(code).toMatch(
      /echo CC_x86_64_unknown_linux_musl=gcc\n[\s\S]*uses: Swatinem\/rust-cache@/,
    );
  });

  // A0PReBJ8: Android unit's push skips the tests a pull request's run passed on the same files.
  it('Android unit’s push skips when a pull request passed the same Android files', () => {
    const code = read('android-unit.yml').replace(/^\s*#.*$/gm, '');
    const job = (name: string) => jobsOf(code).find((j) => j.startsWith(`  ${name}:`)) ?? '';
    expect(job('reuse')).not.toMatch(/^ {4}if:/m);
    expect(job('test')).toMatch(
      /^ {4}needs: reuse\n {4}if: needs\.reuse\.outputs\.pr_run == '' && !github\.event\.pull_request\.draft$/m,
    );
    // The push looks up the very key the pull request's pass is marked with.
    const keys = [...code.matchAll(/echo "key=\$\((git rev-parse [^)]*)\)"/g)].map((m) => m[1]);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[0]).toMatch(/HEAD:apps\/android HEAD:\.github\/workflows\/android-unit\.yml/);
    expect(job('reuse')).toMatch(/SAME_MARK: android-unit-pass$/m);
    expect(job('test').trimEnd()).toMatch(
      /name: android-unit-pass-\$\{\{ steps\.key\.outputs\.key \}\}\n(?:.*\n)*.*$/,
    );
    // It skips only when main has test's caches, under test's keys.
    const gradle = (j: string) => /^ {10}files=\$\(find .*$/m.exec(job(j))?.[0];
    expect(gradle('reuse')).toBeTruthy();
    expect(gradle('reuse')).toBe(gradle('test'));
    const sdk = /^ {10}key: (android-sdk-\S+)$/m.exec(job('test'))?.[1];
    expect(sdk).toBeTruthy();
    expect(job('reuse')).toContain(`echo "sdk ${sdk}"`);
    expect(job('reuse')).toMatch(
      /if: github\.event_name == 'push' && steps\.missing\.outputs\.gradle == 'false' && steps\.missing\.outputs\.sdk == 'false'$/m,
    );
    expect(job('test').indexOf('unit-tests.sh')).toBeLessThan(
      job('test').indexOf('android-unit-pass-'),
    );
  });

  // zmX0we10: a run restores only its own ref's caches and main's, so a pull request's or merge
  // group's entry is read by nothing again, yet it counts toward the repo's 10 GB and evicts main's.
  it('only main saves a cache', () => {
    // Jobs that run only on main (or are tiny and run only in full runs).
    const MAIN_ONLY: Record<string, string[] | 'all'> = {
      'nightly.yml': 'all',
      'ci.yml': ['warm', 'warm-pnpm', 'warm-pnpm-site', 'coverage-map', 'timings'],
    };
    const bad: string[] = [];
    for (const file of files) {
      const allowed = MAIN_ONLY[file];
      if (allowed === 'all') continue;
      for (const job of jobsOf(read(file).replace(/^\s*#.*$/gm, ''))) {
        const name = /^ {2}([\w-]+):/.exec(job)?.[1] ?? '';
        if (allowed?.includes(name)) continue;
        for (const step of job.split(/\n(?= {6}- )/)) {
          const where = `${file} ${name}: ${/name: (.*)/.exec(step)?.[1] ?? ''}`;
          if (/uses: actions\/cache@/.test(step))
            bad.push(`${where} (actions/cache saves on every ref)`);
          if (
            /uses: actions\/cache\/save@/.test(step) &&
            !/^ {8}if: github\.ref == 'refs\/heads\/main'/m.test(step)
          )
            bad.push(`${where} (save without the main check)`);
          if (
            /uses: Swatinem\/rust-cache@/.test(step) &&
            // Further `&&` conditions only narrow it; an `||` could let another ref save.
            !/save-if: (?:false|\$\{\{ github\.ref == 'refs\/heads\/main'(?: && [^|{}\n]+)? \}\})$/m.test(
              step,
            )
          )
            bad.push(`${where} (rust-cache without save-if)`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  // IScRDWQD: the test image is built once per run, not in every job that starts the stack.
  it('builds the test image once and passes it to the stack', () => {
    const code = read('ci.yml').replace(/^\s*#.*$/gm, '');
    expect(code.match(/file: dev\/e2e\.Dockerfile/g)).toHaveLength(1);
    for (const j of jobsOf(code).filter((x) => x.includes('./.github/actions/stack')))
      expect(j, j.trim().split(':')[0]).toMatch(/^ {4}needs: \[.*\btest-image\b.*\]$/m);
    const stack = readFileSync(
      new URL('../../../.github/actions/stack/action.yml', import.meta.url),
      'utf8',
    );
    expect(stack).not.toMatch(/build-push-action/);
    // Its artifact leaves out Playwright's base, which every job that loads it pulls first.
    expect(code).toMatch(/dev\/test-image\.sh slim test-image\.tar/);
    expect(stack.indexOf('dev/test-image.sh pull')).toBeGreaterThan(-1);
    expect(stack.indexOf('dev/test-image.sh pull')).toBeLessThan(
      stack.indexOf('docker load -i test-image.tar'),
    );
    for (const j of jobsOf(code).filter((x) => x.includes('docker load -i test-image.tar')))
      expect(j, j.trim().split(':')[0]).toMatch(
        /dev\/test-image\.sh pull\n.*docker load -i test-image\.tar/,
      );
  });
});

describe("the native app's smoke run", () => {
  // Its test files came with ffmpeg from apt: a mirror that stalled made the job red (5Pc6Ajlu).
  it('installs nothing from apt: its test files are in the repo or made with Java', () => {
    const smoke = new URL('../../../apps/android/native/smoke/', import.meta.url);
    const scripts = readdirSync(smoke).filter((f) => f.endsWith('.sh'));
    expect(scripts).toContain('attachments.sh');
    for (const script of scripts) {
      const code = readFileSync(new URL(script, smoke), 'utf8').replace(/^\s*#.*$/gm, '');
      expect(code, script).not.toMatch(/\bapt(?:-get)?\b|\bffmpeg\b/);
    }
  });
});

describe('the nightly', () => {
  // A red night shows in Actions only; internal issues live in Ensydo (dnAEqMwU).
  it('opens no GitHub issues', () => {
    const code = read('nightly.yml').replace(/^\s*#.*$/gm, '');
    expect(code).not.toMatch(/\bgh issue\b|issues:\s*write/);
  });
});

// The repo's own composite actions (.github/actions/*/action.yml) run inside those workflows:
// the same rules for what they use and run.
describe('the GitHub actions', () => {
  const actions = new URL('../../../.github/actions/', import.meta.url);
  const names = readdirSync(actions);
  it('are there', () => expect(names).toContain('stack'));
  for (const name of names)
    it(`${name} keeps the public-repo rules`, () => {
      const text = readFileSync(new URL(`${name}/action.yml`, actions), 'utf8');
      // problems() wants a workflow's frame; an action has none of its own.
      const asWorkflow = `permissions:\n  contents: read\njobs:\n  a:\n    timeout-minutes: 1\n${text.replace(/^(?=.)/gm, '    ')}`;
      expect(problems(asWorkflow)).toEqual([]);
    });
});

describe('the release workflow (P0eiKjae)', () => {
  const rel = read('release.yml');
  const code = rel.replace(/^\s*#.*$/gm, '');
  const job = (name: string) => jobsOf(code).find((j) => j.startsWith(`  ${name}:`)) ?? '';

  it('starts only by hand or on the clock, never from a push or a pull request', () => {
    expect(triggers(code).sort()).toEqual(['schedule', 'workflow_dispatch']);
  });
  it('releases on the clock only once RELEASE_SCHEDULE is on (the cut-over flips it)', () => {
    expect(job('version')).toMatch(
      /^ {4}if: github\.event_name != 'schedule' \|\| vars\.RELEASE_SCHEDULE == 'on'$/m,
    );
  });
  it('decides the release (its draft) only after the whole e2e suite and the site passed', () => {
    expect(job('draft')).toMatch(/^ {4}needs: \[version, e2e, site\]$/m);
    expect(job('e2e')).not.toMatch(/affected/);
    // The one thing it leaves out: the @visual tests, which every nightly runs (below).
    expect(job('e2e').replace('--grep-invert @visual ', '')).not.toMatch(/--grep/);
  });
  it('leaves @visual tests only to a nightly that runs them', () => {
    const ci = read('ci.yml').replace(/^\s*#.*$/gm, '');
    expect(ci).not.toMatch(/@visual|--grep-invert/);
  });
  it('builds the test image once, for the shards and the site', () => {
    expect(job('e2e')).not.toMatch(/build-push-action/);
    expect(job('site')).not.toMatch(/e2e\.Dockerfile/);
    expect(job('test-image')).toMatch(/file: dev\/e2e\.Dockerfile/);
  });
  // actions/download-artifact sits out a crawling download until the job's time limit (xDzlhfj8).
  it('starts a crawling download of the test image again', () => {
    for (const name of ['e2e', 'site']) {
      expect(job(name), name).toMatch(/^ {10}dev\/download-artifact\.sh test-image$/m);
      expect(job(name), name).not.toMatch(/^ {10}name: (?:test|release)-images?$/m);
    }
  });
  it('publishes the images the gates tested, not a rebuild', () => {
    expect(job('images')).not.toMatch(/build-push-action|docker buildx build/);
    expect(job('images')).toMatch(/FROM ensydo:ci\\nENV ENSYDO_VERSION/);
  });
  // XKrr5gi5: builds run beside the gates; signing waits for them (`draft`), so a commit the gates
  // turn down gets no signed app and uses up no AMO version.
  it('signs only after the gates', () => {
    for (const name of ['android-sign', 'extension-sign']) {
      expect(job(name), name).toMatch(/^ {4}needs: \[[^\]]*\bdraft\b[^\]]*\]$/m);
      expect(job(name), name).toMatch(
        /^ {4}if: (?:>-\n {6})?\$\{\{ !cancelled\(\) && needs\.draft\.result == 'success' && /m,
      );
    }
    // AMO takes a version once: the extension is signed only when no other build can still turn
    // the run red (and the next run repeat the version).
    for (const other of ['android-sign', 'cli', 'desktop', 'windows'])
      expect(job('extension-sign'), other).toContain(`needs.${other}.result == 'success'`);
  });
  // gGCekgZA: the release appears only at the very end, complete; a red run leaves no tag, so the
  // next run releases the same version (gh-release.test.ts, "no version is skipped").
  it('tags once every file is on the draft, then the images, then publishes last', () => {
    const needs = (name: string) =>
      (/^ {4}needs: \[([^\]]*)\]$/m.exec(job(name))?.[1] ?? '').split(', ');
    expect(needs('attach')).toContain('draft');
    expect(needs('tag')).toContain('attach');
    expect(job('tag')).toMatch(
      /if: \$\{\{ !cancelled\(\) && needs\.attach\.result == 'success' \}\}/,
    );
    // No image of a version before its tag: a run red before it may see the version go to
    // another commit.
    expect(needs('images')).toContain('tag');
    expect(job('images')).toMatch(/needs\.tag\.result == 'success'/);
    expect(needs('publish')).toEqual(expect.arrayContaining(['tag', 'images']));
    expect(job('publish')).toMatch(
      /needs\.tag\.result == 'success' && needs\.images\.result == 'success'/,
    );
    for (const after of ['play', 'extension-publish']) {
      expect(needs(after), after).toContain('publish');
      expect(job(after), after).toMatch(/needs\.publish\.result == 'success'/);
    }
    const only = (cmd: string) =>
      jobsOf(code)
        .filter((j) => j.includes(`gh-release.ts ${cmd} `))
        .map((j) => j.slice(2, j.indexOf(':')));
    expect(only('tag')).toEqual(['tag']);
    expect(only('publish')).toEqual(['publish']);
    expect(only('extension')).toEqual(['extension-publish']);
    expect(only('draft')).toEqual(['draft']);
    // The release text and the files: the draft's, never a published release's before the end.
    for (const gone of ['notes', 'latest']) expect(job(gone), gone).toBe('');
  });
  // The switch (docs/native-switch.md): servers offer phones the first .apk of the version release,
  // and that is the native app, an update of the Capacitor app in place.
  it('signs and attaches the native Android app as the app for phones, and no other', () => {
    const needs = (name: string) =>
      (/^ {4}needs: \[([^\]]*)\]$/m.exec(job(name))?.[1] ?? '').split(', ');
    expect(needs('android-sign')).toEqual(['version', 'android', 'android-native', 'draft']);
    expect(job('android-sign')).toMatch(/needs\.android-native\.result == 'success'/);
    expect(job('android-native')).toMatch(/name: android-unsigned-phone\n/);
    expect(job('android')).toMatch(/name: android-unsigned-watch\n/);
    // Each job's files in a folder of their own, and only the expected ones reach the signing.
    expect(job('android-sign')).toMatch(/name: android-unsigned-phone\n {10}path: from-phone\n/);
    expect(job('android-sign')).toMatch(
      /pattern: android-unsigned-watch\n {10}merge-multiple: true\n {10}path: from-watch\n/,
    );
    expect(job('android-sign')).toMatch(
      /check-unsigned\.sh "ensydo-\$\{TAG#v\}-\$\{SHA::7\}" from-phone from-watch unsigned\n/,
    );
    expect(job('android-sign')).toMatch(/sign\.sh unsigned signed\n/);
    // And by the certificate the server names for App Links and passkeys, which every release had.
    const cert = /RELEASE_CERT_SHA256: &str = "([0-9A-F:]+)"/.exec(
      readFileSync(new URL('../../../crates/ensydo-server/src/config.rs', import.meta.url), 'utf8'),
    )?.[1];
    expect(job('android-sign')).toContain(
      `APK_CERT_SHA256: ${cert?.replaceAll(':', '').toLowerCase()}\n`,
    );
    // `android` builds the watch app alone, and needs nothing of the web app or pnpm for it.
    expect(job('android')).toMatch(/:wear:assembleRelease\)\n/);
    expect(job('android')).toMatch(/:wear:bundleRelease\)\n/);
    expect(job('android')).not.toMatch(/(?<!:wear:)(?:assemble|bundle)\w*Release/);
    expect(needs('android')).toEqual(['version']);
    expect(job('android')).not.toMatch(/pnpm|corepack/);
    // The bundle's features are checked before anything can reach Play (JbH78Bzq).
    expect(job('android-native')).toMatch(/check-features\.ts native-files\/\*-play\.aab/);
    // So are Firebase's values, in both files: without them no change wakes the app (YubVtrVn).
    expect(job('android-native')).toMatch(
      /check-firebase\.ts native-files\/\*-play\.apk native-files\/\*-play\.aab/,
    );
    // Before the keys: the phone's APK is com.ensydo.app with the Rust core in it.
    const sign = job('android-sign');
    const check = sign.indexOf('- name: It is the native app');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(sign.indexOf('- name: Sign\n'));
    expect(
      readFileSync(
        new URL('../../../apps/android/native/gradle.properties', import.meta.url),
        'utf8',
      ),
    ).toMatch(/^ensydoAppId=com\.ensydo\.app$/m);
    // CI tests the app under the ID it's released with.
    expect(code + read('native-app.yml')).not.toContain('-PensydoAppId');
    // It holds no secret and no write permission: it runs Gradle and Cargo.
    expect(job('android-native')).not.toMatch(/secrets\.|write/);
  });
  it("builds the extension as this release's version, before the tag exists", () => {
    const build = job('extension');
    const tag = build.indexOf('git tag -f "$TAG" "$SHA"');
    expect(tag).toBeGreaterThan(-1);
    expect(tag).toBeLessThan(build.indexOf('pnpm --filter @ensydo/extension build'));
  });
  it('a dry run keeps the signed Android app to itself', () => {
    expect(job('android-sign')).toMatch(
      /- name: Upload the signed files\n {8}if: \$\{\{ env\.DRY == '' \}\}\n/,
    );
  });
  it('a dry run writes nothing: every write goes through DRY or is skipped', () => {
    expect(code).toMatch(
      /^ {2}DRY: \$\{\{ \(inputs\.dry == 'true' \|\| inputs\.play-only == 'true'\) && '1' \|\| '' \}\}$/m,
    );
    expect(job('images')).toMatch(/if \[ -n "\$DRY" \]/);
    expect(job('play')).toMatch(/&& inputs\.dry != 'true' && inputs\.play-only != 'true' \}\}$/m);
    // DRY isn't undone anywhere, and only the two upload steps and `play` ask for it another way.
    expect(code.match(/^\s*DRY:/gm)).toHaveLength(1);
  });
  // The switch's first step (docs/native-switch.md): Google Play's testers before any release.
  it('play-only is a dry run plus the phone’s bundle on Google Play, off by default', () => {
    // A choice: with free text, `yes` would be neither a dry run nor play-only but a real release.
    for (const input of ['dry', 'play-only'])
      expect(code).toMatch(
        new RegExp(
          `\\n {6}${input}:\\n {8}description: .*\\n {8}type: choice\\n {8}options: \\['false', 'true'\\]\\n {8}default: 'false'\\n`,
        ),
      );
    const asked = "inputs.play-only == 'true' && inputs.dry != 'true' }}\n";
    // The bundle alone leaves the signing job, never an APK, under a name only `play-first` reads.
    const steps = job('android-sign')
      .split(/\n(?= {6}- )/)
      .filter((x) => x.includes('play-only'));
    expect(steps).toHaveLength(1);
    expect(steps[0]).toContain(`        if: \${{ ${asked}`);
    expect(steps[0]).toMatch(/\n {10}path: signed\/\*-play\.aab\n/);
    expect(steps[0]).toMatch(/\n {10}retention-days: 1\n/);
    expect(code.match(/name: play-only-bundle\n/g)).toHaveLength(2);
    const first = job('play-first');
    // Only a commit whose every build is green goes to the testers.
    expect(first).toMatch(
      /^ {4}needs: \[version, android-sign, cli, extension, desktop, windows\]$/m,
    );
    for (const build of ['android-sign', 'cli', 'extension', 'desktop', 'windows'])
      expect(first, build).toContain(`needs.${build}.result == 'success'`);
    expect(first).toContain(`&& ${asked}`);
    expect(first).toMatch(/name: play-only-bundle\n/);
    // It writes nothing on GitHub, and no release job waits for it.
    for (const name of ['play-first', 'play-cert']) {
      expect(job(name)).toMatch(/^ {4}permissions:\n {6}contents: read\n {4}\w/m);
      expect([...job(name).matchAll(/gh-release\.ts ([\w-]+)/g)].map((m) => m[1])).toEqual([name]);
    }
    // The key is asked for apart: again without touching the track.
    expect(job('play-cert')).toMatch(/needs\.play-first\.result == 'success' \}\}$/m);
    const after = jobsOf(code).filter((j) => /^ {4}needs: .*play-(?:first|cert)/m.test(j));
    expect(after).toEqual([job('play-cert')]);
  });
  it('runs gh-release.ts only where Node 24 is (it needs .ts and import.meta.main)', () => {
    for (const j of jobsOf(code).filter((x) => x.includes('gh-release.ts')))
      expect(j, j.split(':')[0]).toMatch(
        /node:24-bookworm@|actions\/setup-node@[0-9a-f]{40}[\s\S]*node-version: '24'|node-v24\.|electronuserland\/builder:wine@/,
      );
  });
});

describe('the rules catch', () => {
  const good = `name: X
on: push
permissions:
  contents: read
jobs:
  a:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - name: Hello
        env:
          REF: \${{ github.head_ref }}
        run: |
          echo "$REF"
`;
  const bad = (from: string, to: string) => {
    expect(good).toContain(from);
    return problems(good.replace(from, to));
  };

  it('nothing in a workflow that keeps them', () => {
    expect(problems(good)).toEqual([]);
  });
  it('secrets, however they are read', () => {
    expect(bad('${{ github.head_ref }}', "${{ secrets['TOKEN'] }}")).toEqual(['uses secrets']);
    expect(bad('${{ github.head_ref }}', '${{ toJSON(secrets) }}')).toEqual(['uses secrets']);
    expect(bad('    steps:', '    secrets: inherit\n    steps:')).toEqual(['uses secrets']);
    expect(bad('REF: ${{ github.head_ref }}', 'T: ${{ secrets.TOKEN }}')).toEqual(['uses secrets']);
  });
  it("only public-check's patterns, by that exact name", () => {
    expect(bad('REF: ${{ github.head_ref }}', 'P: ${{ secrets.PUBLIC_CHECK_PATTERNS }}')).toEqual(
      [],
    );
    expect(
      bad('REF: ${{ github.head_ref }}', 'P: ${{ secrets.PUBLIC_CHECK_PATTERNS || secrets.X }}'),
    ).toEqual(['uses secrets']);
  });
  it('pull_request_target and workflow_run, in every form', () => {
    expect(bad('on: push', 'on:\n  pull_request_target:')).toHaveLength(1);
    expect(bad('on: push', 'on: pull_request_target')).toHaveLength(1);
    expect(bad('on: push', 'on: [push, workflow_run]')).toHaveLength(1);
  });
  it('missing or wider permissions', () => {
    expect(bad('permissions:\n  contents: read\n', '')).toHaveLength(1);
    expect(bad('  contents: read\n', '  contents: read\n  packages: write\n')).toHaveLength(2);
  });
  it('a write permission, also in a job of a scheduled workflow', () => {
    const write = (on: string) =>
      problems(
        good
          .replace('on: push', on)
          .replace('    steps:\n', `    permissions:\n      issues: write\n    steps:\n`)
          .replace(/ {6}- uses: actions\/checkout@.*\n/, ''),
      );
    expect(write('on: push')).toEqual(['asks for a write permission']);
    expect(write('on: [schedule, workflow_dispatch]')).toEqual(['asks for a write permission']);
  });
  it('a self-hosted runner', () => {
    expect(bad('runs-on: ubuntu-latest', 'runs-on: self-hosted')).toHaveLength(1);
    expect(bad('runs-on: ubuntu-latest', 'runs-on: [self-hosted, linux]')).toHaveLength(1);
    expect(bad('runs-on: ubuntu-latest', 'runs-on: ubuntu-large')).toHaveLength(1);
  });
  it('an action on a tag', () => {
    expect(bad('@3d3c42e5aac5ba805825da76410c181273ba90b1', '@v7')).toHaveLength(1);
  });
  it("only this repo's own actions by path", () => {
    const own = 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1';
    expect(bad(own, './.github/actions/stack')).toEqual([]);
    expect(bad(own, './elsewhere/stack')).toHaveLength(1);
    expect(bad(own, 'someone/action/.github/actions/x@main')).toHaveLength(1);
  });
  it('an expression in a run block', () => {
    expect(bad('echo "$REF"', 'echo "${{ github.head_ref }}"')).toHaveLength(1);
    expect(
      bad('echo "$REF"', '# ${{ github.event.pull_request.title }}\n          echo'),
    ).toHaveLength(1);
    const folded = good
      .replace('run: |', 'run: >-')
      .replace('echo "$REF"', 'echo ${{ github.head_ref }}');
    expect(problems(folded)).toHaveLength(1);
    expect(
      bad('run: |\n          echo "$REF"', 'run: echo ${{ github.event.pull_request.title }}'),
    ).toHaveLength(1);
  });
  it('a release workflow: secrets and writes only in the release environment', () => {
    const relGood = good
      .replace('on: push', 'on:\n  schedule:\n    - cron: "0 * * * *"\n  workflow_dispatch:')
      .replace(
        '    timeout-minutes: 5\n',
        '    timeout-minutes: 5\n    environment: release\n    permissions:\n      contents: write\n',
      )
      .replace('REF: ${{ github.head_ref }}', 'KEY: ${{ secrets.KEY }}');
    expect(problems(relGood, 'release.yml')).toEqual([]);
    // Any other workflow with the same triggers (the nightlies) keeps the strict rules.
    expect(problems(relGood, 'nightly.yml')).toEqual([
      'uses secrets',
      'asks for a write permission',
    ]);
    expect(problems(relGood.replace('    environment: release\n', ''), 'release.yml')).toEqual([
      'job a: secrets or a write permission outside the release environment',
    ]);
    expect(problems(relGood.replace('  workflow_dispatch:', '  push:'), 'release.yml')).toEqual([
      'uses secrets',
      'asks for a write permission',
    ]);
    expect(
      problems(
        relGood.replace('permissions:\n  contents: read\n', 'permissions:\n  contents: write\n'),
        'release.yml',
      ),
    ).toContain('secrets or a write permission for the whole workflow');
    expect(
      problems(relGood.replace('    steps:', '    secrets: inherit\n    steps:'), 'release.yml'),
    ).toContain('uses secrets');
  });
  // T8Da0JOu: the image mirror writes its packages, from a push, the clock or by hand only.
  it('the image mirror: packages: write in a job, never from a pull request, no secret', () => {
    const mirror = good
      .replace(
        'on: push',
        'on:\n  push:\n  schedule:\n    - cron: "0 4 * * *"\n  workflow_dispatch:',
      )
      .replace(
        '    timeout-minutes: 5\n',
        '    timeout-minutes: 5\n    permissions:\n      contents: read\n      packages: write\n',
      )
      .replace('REF: ${{ github.head_ref }}', 'TOKEN: ${{ github.token }}');
    expect(problems(mirror, 'mirror.yml')).toEqual([]);
    // Any other workflow keeps the strict rules.
    expect(problems(mirror, 'image.yml')).toEqual(['asks for a write permission']);
    // A pull request (anyone's code) takes the strict rules too.
    expect(problems(mirror.replace('  push:', '  pull_request:'), 'mirror.yml')).toEqual([
      'asks for a write permission',
    ]);
    expect(problems(mirror.replace('packages: write', 'contents: write'), 'mirror.yml')).toEqual([
      'job a: a write permission other than packages',
    ]);
    expect(
      problems(
        mirror.replace('permissions:\n  contents: read\n', 'permissions:\n  packages: write\n'),
        'mirror.yml',
      ),
    ).toContain('a write permission for the whole workflow');
    expect(problems(mirror.replace('echo "$REF"', 'pnpm install'), 'mirror.yml')).toEqual([
      'job a: a write permission next to a build',
    ]);
    expect(
      problems(mirror.replace('${{ github.token }}', '${{ secrets.GITHUB_TOKEN }}'), 'mirror.yml'),
    ).toEqual(['uses secrets']);
  });
  // XKrr5gi5: the release built and signed in one job, and every build could write to the repo.
  it('a release workflow: no secret or write permission next to a build', () => {
    const rel = (perm: string, secret: string, run: string) =>
      problems(
        good
          .replace('on: push', 'on:\n  schedule:\n    - cron: "0 * * * *"\n  workflow_dispatch:')
          .replace(
            '    timeout-minutes: 5\n',
            `    timeout-minutes: 5\n    environment: release\n    permissions:\n      contents: ${perm}\n`,
          )
          .replace('REF: ${{ github.head_ref }}', secret)
          .replace('echo "$REF"', run),
        'release.yml',
      );
    const key = 'KEY: ${{ secrets.ANDROID_KEYSTORE_B64 }}';
    const none = 'REF: ${{ github.sha }}';
    // Signing or attaching apart from the build: fine.
    expect(rel('read', key, 'apksigner sign "$1"')).toEqual([]);
    expect(rel('write', none, 'node attach.ts')).toEqual([]);
    expect(rel('read', none, 'pnpm install --frozen-lockfile\n          ./gradlew build')).toEqual(
      [],
    );
    for (const run of [
      'pnpm install --frozen-lockfile',
      'pnpm i',
      '(cd android && ./gradlew --no-daemon assembleRelease)',
      'npx web-ext sign',
      'pnpm dlx web-ext sign',
      'npm ci',
    ]) {
      expect(rel('read', key, run), run).toEqual([
        'job a: secrets or a write permission next to a build',
      ]);
      expect(rel('write', none, run), run).toEqual([
        'job a: secrets or a write permission next to a build',
      ]);
    }
    // One package's tools for the secret they use (Play, AMO): not a signing key, no write.
    const filtered = 'pnpm install --frozen-lockfile --filter @ensydo/release';
    expect(rel('read', 'P: ${{ secrets.PLAY_SERVICE_ACCOUNT_B64 }}', filtered)).toEqual([]);
    expect(rel('read', key, filtered)).toEqual([
      'job a: a signing key or a write permission next to an install',
    ]);
    expect(rel('read', 'K: ${{ secrets.ENSYDO_BOT_PRIVATE_KEY }}', filtered)).toEqual([
      'job a: a signing key or a write permission next to an install',
    ]);
    expect(rel('write', none, filtered)).toEqual([
      'job a: a signing key or a write permission next to an install',
    ]);
  });
  it('triggers in every form', () => {
    expect(triggers('on: push\n')).toEqual(['push']);
    expect(triggers('on: [push, pull_request]\n')).toEqual(['push', 'pull_request']);
    expect(triggers('on:\n  schedule:\n    - cron: x\n  workflow_dispatch:\n\njobs:\n')).toEqual([
      'schedule',
      'workflow_dispatch',
    ]);
  });
  it('a job without a timeout', () => {
    expect(bad('    timeout-minutes: 5\n', '')).toEqual(['job a: no timeout-minutes']);
    expect(bad('  a:\n', '  a: # first\n')).toEqual([]);
    const commented = good
      .replace('    timeout-minutes: 5\n', '')
      .replace('  a:\n', '  a: # first\n');
    expect(problems(commented)).toEqual(['job a: no timeout-minutes']);
  });
  it("a step's own limit that its job's would cut off", () => {
    const run = (line: string) => bad('          echo "$REF"\n', `          ${line}\n`);
    expect(run('timeout 5m dev/x.sh')).toEqual(['job a: a limit of 5 min in one of 5']);
    expect(bad('          REF: ', '          LIMIT: 5\n          REF: ')).toEqual([
      'job a: a limit of 5 min in one of 5',
    ]);
    expect(
      problems(good.replace('minutes: 5', 'minutes: 10').replace('echo', 'timeout 5m echo')),
    ).toEqual([]);
  });
  it("a job that calls this repo's workflow: no timeout of its own, someone else's isn't pinned", () => {
    const calls = (wf: string) => `${good}  b:\n    needs: a\n    uses: ${wf}\n`;
    expect(problems(calls('./.github/workflows/native-app.yml'))).toEqual([]);
    expect(problems(calls('someone/else/.github/workflows/x.yml@main'))).toEqual([
      'uses someone/else/.github/workflows/x.yml@main: not pinned to a commit',
      'job b: no timeout-minutes',
    ]);
  });
});
