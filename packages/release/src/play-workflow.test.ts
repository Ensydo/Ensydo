import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// release.yaml's `play` job and play.yaml (RDNowZFa), cut like apps/android/scripts
// release-workflow.test.ts does: jobs at their `  <name>:` line without comment lines, steps at
// `- name:`. Here, not there: a change in apps/android makes the next release an APK update.
const read = (f: string) =>
  readFileSync(new URL(`../../../.gitea/workflows/${f}`, import.meta.url), 'utf8');
const workflow = read('release.yaml');
const jobs = new Map(
  workflow
    .slice(workflow.indexOf('\njobs:\n'))
    .split(/\n(?= {2}[a-z0-9-]+:\n)/)
    .slice(1)
    .map((text) => [text.slice(2, text.indexOf(':')), text.replace(/^\s*#.*\n/gm, '')] as const),
);
const stepsOf = (job: string) =>
  jobs
    .get(job)!
    .split(/\n {6}- name: /)
    .slice(1)
    .map((text) => ({ name: text.slice(0, text.indexOf('\n')).trim(), text }));
const runOf = (text: string) => text.slice(text.indexOf('run:'));

describe('the Google Play upload (RDNowZFa)', () => {
  const byHand = readFileSync(
    new URL('../../../.gitea/workflows/play.yaml', import.meta.url),
    'utf8',
  );
  const steps = stepsOf('play');
  const step = (name: string) => steps.find((s) => s.name === name)!.text;

  it('runs after android, and nothing waits for it', () => {
    expect(jobs.get('play')).toMatch(/needs: \[version, android\]/);
    for (const [name, text] of jobs)
      if (name !== 'play') expect(text.slice(0, 400), name).not.toMatch(/\bplay\b/);
  });

  it('has its key only in env, not in the install, and skips the upload without it', () => {
    expect(steps.map((s) => s.name)).toEqual([
      'Checkout code',
      'Play key',
      'Install',
      'Upload to Google Play',
    ]);
    const withKey = steps.filter((s) => s.text.includes('PLAY_SERVICE_ACCOUNT_B64 }}'));
    expect(withKey.map((s) => s.name)).toEqual(['Play key', 'Upload to Google Play']);
    for (const s of withKey) {
      const uses = s.text.split('\n').filter((l) => l.includes('secrets.PLAY_SERVICE_ACCOUNT_B64'));
      expect(uses).toEqual([
        '          PLAY_SERVICE_ACCOUNT_B64: ${{ secrets.PLAY_SERVICE_ACCOUNT_B64 }}',
      ]);
      expect(runOf(s.text)).not.toContain('secrets.');
    }
    expect(runOf(step('Play key'))).toMatch(/\[ -n "\$PLAY_SERVICE_ACCOUNT_B64" \]/);
    for (const name of ['Install', 'Upload to Google Play'])
      expect(step(name)).toMatch(/if: steps\.key\.outputs\.set == 'true'/);
    expect(runOf(step('Upload to Google Play'))).toMatch(
      /^run: node packages\/release\/src\/cli\.ts play-upload "\$TAG"\n/,
    );
  });

  it('is the same job in play.yaml, for any release by hand', () => {
    const code = (text: string) =>
      text
        .split('\n')
        .filter((l) => l.trim() && !/^\s*#/.test(l))
        .join('\n')
        .trimEnd();
    const own = code(byHand.slice(byHand.indexOf('\n  play:\n') + 1));
    const fromRelease = jobs
      .get('play')!
      .replace(/ {4}needs: .*\n {4}if: .*\n/, '')
      .replace('${{ needs.version.outputs.tag }}', '${{ inputs.tag }}')
      .replace('${{ needs.version.outputs.sha }}', '${{ github.sha }}');
    expect(own).toBe(code(fromRelease));
  });
});

describe('the release tool without an install', () => {
  it('imports npm packages only in play-google.ts, which play-upload loads when it runs', async () => {
    const { readdirSync } = await import('node:fs');
    const dir = new URL('./', import.meta.url);
    const withPackages = readdirSync(dir)
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
      .filter((f) =>
        [
          ...readFileSync(new URL(f, dir), 'utf8').matchAll(
            /^import (?!type )[^;]*?from '([^']+)'/gm,
          ),
        ]
          .map((m) => m[1]!)
          .some((p) => !p.startsWith('node:') && !p.startsWith('.')),
      );
    // notes, prune and the gates run the tool with no node_modules.
    expect(withPackages).toEqual(['play-google.ts']);
    expect(readFileSync(new URL('cli.ts', dir), 'utf8')).toContain(
      "await import('./play-google.ts')",
    );
  });
});
