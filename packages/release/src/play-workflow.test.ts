import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// release.yml's `play` job (RDNowZFa), cut like apps/android/scripts release-workflow.test.ts
// does: jobs at their `  <name>:` line without comment lines, steps at `- name:`. Here, not
// there: a change in apps/android makes the next release an APK update.
const workflow = readFileSync(
  new URL('../../../.github/workflows/release.yml', import.meta.url),
  'utf8',
);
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
  const steps = stepsOf('play');
  const step = (name: string) => steps.find((s) => s.name === name)!.text;

  it('runs once the release is published (every file on it), and nothing waits for it', () => {
    expect(jobs.get('play')).toMatch(/needs: \[version, publish\]/);
    // Published, not "publish ran": a release that isn't out has no bundle to read (gGCekgZA).
    expect(jobs.get('play')).toMatch(/needs\.publish\.result == 'success'/);
    for (const [name, text] of jobs)
      if (name !== 'play' && name !== 'play-native')
        expect(text.slice(0, 400), name).not.toMatch(/\bplay(?:-native)?\b/);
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
      /^run: node packages\/release\/src\/gh-release\.ts play-upload "\$TAG"\n/,
    );
  });
});

describe('the native app’s Google Play upload', () => {
  const steps = stepsOf('play-native');
  const step = (name: string) => steps.find((s) => s.name === name)!.text;

  it('runs once the release is out and the native files are signed, and nothing waits for it', () => {
    expect(jobs.get('play-native')).toMatch(/needs: \[version, publish, android-native-sign\]/);
    expect(jobs.get('play-native')).toMatch(/needs\.publish\.result == 'success'/);
    expect(jobs.get('play-native')).toMatch(/needs\.android-native-sign\.result == 'success'/);
    // The version release's jobs don't need it or the native build.
    for (const job of ['publish', 'play', 'native-publish'])
      expect(jobs.get(job)!.slice(0, 400), job).not.toMatch(
        /\bandroid-native\b(?!-sign)|play-native/,
      );
  });

  it('has its key only in env, and downloads, installs and uploads only with it', () => {
    expect(steps.map((s) => s.name)).toEqual([
      'Checkout code',
      'Play key',
      'Download the signed native files',
      'Install',
      'Upload to Google Play',
    ]);
    const withKey = steps.filter((s) => s.text.includes('PLAY_SERVICE_ACCOUNT_B64 }}'));
    expect(withKey.map((s) => s.name)).toEqual(['Play key', 'Upload to Google Play']);
    for (const s of withKey) expect(runOf(s.text)).not.toContain('secrets.');
    for (const name of ['Download the signed native files', 'Install', 'Upload to Google Play'])
      expect(step(name)).toMatch(/if: steps\.key\.outputs\.set == 'true'/);
    expect(step('Download the signed native files')).toMatch(/name: android-native\n/);
    expect(runOf(step('Upload to Google Play'))).toMatch(
      /^run: node packages\/release\/src\/gh-release\.ts play-native "\$TAG" native-files\n/,
    );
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
    // notes, latest and the gates run the tool with no node_modules.
    expect(withPackages).toEqual(['play-google.ts']);
    expect(readFileSync(new URL('gh-release.ts', dir), 'utf8')).toContain(
      "await import('./play-google.ts')",
    );
  });
});
