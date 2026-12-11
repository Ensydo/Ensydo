import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The GitHub workflows (.github/workflows, 2u0dGGQX) run on the public repo, where anyone's pull
// request can start them. Gitea ignores that folder while .gitea/workflows exists, so nothing runs
// them before the cut-over: these rules are what keeps them safe until then and after. Read as
// text, like play-workflow.test.ts: no YAML parser in this package.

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
const WRITE = /:\s*write\b/;

/** The jobs of a workflow (without comments), each from its key on. */
const jobsOf = (code: string) =>
  code
    .slice(code.search(/^jobs:\n/m))
    .split(/\n(?= {2}[\w-]+:(?:\s+#.*)?\n)/)
    .slice(1);

/** The one workflow that may hold secrets (P0eiKjae); every other one keeps the strict rules. */
const RELEASE_FILE = 'release.yml';

/** What breaks the rules in one workflow's text; empty when it keeps them. */
function problems(text: string, file = ''): string[] {
  const out: string[] = [];
  const code = text.replace(/^\s*#.*$/gm, '');
  const on = triggers(code);
  const release =
    file === RELEASE_FILE && on.length > 0 && on.every((t) => RELEASE_TRIGGERS.has(t));
  if (/^\s*secrets:\s*inherit/m.test(code)) out.push('uses secrets');
  if (!release) {
    // Signing keys, tokens, the deploy: none of it belongs in public CI. Not even GITHUB_TOKEN by
    // name: actions/checkout uses the job's read-only token by itself.
    if (SECRETS.test(code)) out.push('uses secrets');
    if (WRITE.test(code)) out.push('asks for a write permission');
  } else {
    // The release: secrets and write permissions only in jobs of the `release` environment, which
    // only main may use (its deployment branch rule), never for the whole workflow.
    const head = code.slice(0, code.search(/^jobs:\n/m));
    if (SECRETS.test(head) || WRITE.test(head))
      out.push('secrets or a write permission for the whole workflow');
    for (const job of jobsOf(code))
      if ((SECRETS.test(job) || WRITE.test(job)) && !/^ {4}environment: release$/m.test(job))
        out.push(
          `job ${job.trim().split(':')[0]}: secrets or a write permission outside the release environment`,
        );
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
  // A tag can be moved to other code; a commit can't.
  for (const [, action = ''] of code.matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)/gm))
    if (!/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/.test(action))
      out.push(`uses ${action}: not pinned to a commit`);
  // Script injection: an expression inside a run block is pasted into the shell as code (a
  // branch name, a title), in a shell comment too (a newline ends it). Values go through env:,
  // the shell reads them as variables. On the text with its comments.
  for (const [, , line = '', block = ''] of text.matchAll(
    /^( *)(?:-\s+)?run:\s*[|>]?[-+]?(.*)\n((?:\1 {2,}.*\n|\s*\n)*)/gm,
  ))
    if ((line + block).includes('${{'))
      out.push(`an expression in a run block: ${line || block.trim().split('\n')[0]}`);
  // Every job ends: a hung one would otherwise hold a runner for 6 hours.
  const jobs = jobsOf(code);
  if (!jobs.length) out.push('no jobs');
  for (const job of jobs)
    if (!/^ {4}timeout-minutes:/m.test(job))
      out.push(`job ${job.trim().split(':')[0]}: no timeout-minutes`);
  return out;
}

describe('the GitHub workflows (2u0dGGQX)', () => {
  it('are there: CI, the Android unit tests, the nightlies', () => {
    expect(files.sort()).toEqual(['android-unit.yml', 'ci.yml', 'nightly.yml', 'release.yml']);
  });

  for (const f of files)
    it(`${f} keeps the public-repo rules`, () => {
      expect(problems(read(f), f)).toEqual([]);
    });

  it('CI builds the macOS app and runs the e2e suite in shards', () => {
    const ci = read('ci.yml');
    expect(ci).toMatch(/^ {2}desktop-mac:\n(?: {4}.*\n|\n)*? {4}runs-on: macos-latest$/m);
    expect(ci).toMatch(/pnpm --filter @ensydo\/desktop mac /);
    expect(ci).toMatch(/shard: \[1, 2, 3, 4\]/);
    expect(ci).toMatch(/--shard="\$SHARD\/4"/);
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
  it('tags only after the whole e2e suite and the site passed', () => {
    expect(job('tag')).toMatch(/^ {4}needs: \[version, e2e, site\]$/m);
    expect(job('e2e')).not.toMatch(/--grep|affected/);
  });
  it('publishes the images the gates tested, not a rebuild', () => {
    expect(job('images')).not.toMatch(/build-push-action|docker buildx build/);
    expect(job('images')).toMatch(/FROM ensydo:ci\\nENV ENSYDO_VERSION/);
  });
  it('a dry run writes nothing: every write goes through DRY or is skipped', () => {
    expect(code).toMatch(/^ {2}DRY: \$\{\{ inputs\.dry == 'true' && '1' \|\| '' \}\}$/m);
    expect(job('images')).toMatch(/if \[ -n "\$DRY" \]/);
    expect(job('play')).toMatch(/inputs\.dry != 'true'/);
  });
  it('runs gh-release.ts only where Node 24 is (it needs .ts and import.meta.main)', () => {
    for (const j of jobsOf(code).filter((x) => x.includes('gh-release.ts')))
      expect(j, j.split(':')[0]).toMatch(
        /node:24-bookworm@|actions\/setup-node@[0-9a-f]{40}[\s\S]*node-version: '24'|node-v24\.|electronuserland\/builder:wine@/,
      );
  });
  it('deploys only with INFRA_REPO set, as the Ensydo Bot App', () => {
    expect(job('deploy')).toMatch(/vars\.INFRA_REPO != ''/);
    expect(job('deploy')).toMatch(/actions\/create-github-app-token@[0-9a-f]{40}/);
    // (Its token reaches the infra repo only.)
    expect(job('deploy')).toMatch(/^ {10}repositories: \$\{\{ steps\.infra\.outputs\.name \}\}$/m);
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
  it('pull_request_target and workflow_run, in every form', () => {
    expect(bad('on: push', 'on:\n  pull_request_target:')).toHaveLength(1);
    expect(bad('on: push', 'on: pull_request_target')).toHaveLength(1);
    expect(bad('on: push', 'on: [push, workflow_run]')).toHaveLength(1);
  });
  it('missing or wider permissions', () => {
    expect(bad('permissions:\n  contents: read\n', '')).toHaveLength(1);
    expect(bad('  contents: read\n', '  contents: read\n  packages: write\n')).toHaveLength(2);
  });
  it('a self-hosted runner', () => {
    expect(bad('runs-on: ubuntu-latest', 'runs-on: self-hosted')).toHaveLength(1);
    expect(bad('runs-on: ubuntu-latest', 'runs-on: [self-hosted, linux]')).toHaveLength(1);
    expect(bad('runs-on: ubuntu-latest', 'runs-on: ubuntu-large')).toHaveLength(1);
  });
  it('an action on a tag', () => {
    expect(bad('@3d3c42e5aac5ba805825da76410c181273ba90b1', '@v7')).toHaveLength(1);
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
});
