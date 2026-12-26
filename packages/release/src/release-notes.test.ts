import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Commit } from './conventional.ts';
import {
  changes,
  DOWNLOADS,
  NATIVE_ID_FILE,
  nativeApart,
  nativeOnly,
  releaseNotes,
} from './release-notes.ts';

const c = (subject: string, body = ''): Commit => ({ subject, body });

describe('changes', () => {
  it('groups what readers notice, breaking first, task codes left out; the rest folded, as written', () => {
    const text = changes([
      c('fix: a (AbCd1234)'),
      c('test(e2e): b (AbCd1234)'),
      c('feat(web): c (abc)'),
      c('refactor: d', 'BREAKING CHANGE: e'),
      c('perf(android)!: f'),
      c('perf: g'),
      c('Old style subject'),
      c('Merge branch x'),
      c('fix(release): h (AbCd1234)'),
      c('feat(ci)!: i'),
    ]);
    expect(text).toBe(
      [
        '### Breaking changes\n\n- d\n- **android:** f\n- **ci:** i',
        '### Features\n\n- **web:** c (abc)',
        '### Fixes\n\n- a',
        '### Performance\n\n- g',
        '### Changes\n\n- Old style subject',
        '<details>\n<summary>Internal changes (3): tests, refactoring, tooling, docs</summary>\n\n' +
          '- test(e2e): b\n- Merge branch x\n- fix(release): h\n\n</details>',
      ].join('\n\n'),
    );
  });

  it('says so when every change is internal, and is empty without commits', () => {
    expect(changes([c('test: x')])).toMatch(
      /^Nothing you'll notice: internal changes only\.\n\n<details>/,
    );
    expect(changes([])).toBe('');
  });
});

describe('the native Android app', () => {
  const NATIVE = 'apps/android/native/app/src/main/java/com/ensydo/nativeapp';
  const f = (subject: string, ...files: string[]): Commit => ({ subject, body: '', files });
  // Commits after 0.716.0, their paths shortened to the ones that decide.
  const taken = f(
    "feat(android): take the old app's tasks over on the first start (s0w7UGSM)",
    `${NATIVE}/movein/MoveIn.kt`,
    'crates/ensydo-store-sqlite/src/moved_in.rs',
  );
  const filled = f(
    "feat(core): a store can be filled from the Capacitor app's database (s0w7UGSM)",
    'crates/ensydo-core-uniffi/src/moved_in.rs',
    'crates/ensydo-kernel/src/moved.rs',
  );
  const plan = f(
    'fix(core): a plan the app cannot read shows no raw text (VGdZPQAR)',
    'crates/ensydo-core/src/screens/plan.rs',
  );
  const keystore = f(
    'fix(android): a Keystore that answers late never costs the key (1vUnh4mw)',
    `${NATIVE}/AppViewModel.kt`,
    'apps/android/android/shared/src/main/java/com/ensydo/shared/Vault.kt',
  );
  const hidden = f(
    'fix(core): tasks no longer stay hidden (geqYQrUr)',
    'crates/ensydo-kernel/src/sync/engine/deletions.rs',
  );
  const handover = f(
    'fix(core): one key per version at a handover (2UISYvKQ)',
    'apps/cli/src/session.ts',
    'crates/ensydo-core/src/features/sharing/sharer.rs',
    'crates/ensydo-kernel/src/account.rs',
  );
  const network = f(
    'fix: sync at once when the network is back (ASoWGrDf)',
    `${NATIVE}/core/SyncPoll.kt`,
    'apps/web/src/lib/app/sync-poll.ts',
  );
  const all = [taken, filled, plan, keystore, hidden, handover, network];

  it('has a change to itself when no other app is built from what it touches', () => {
    expect(all.filter(nativeOnly)).toEqual([taken, filled, plan]);
    // Another app's test or a doc beside it changes nothing for that app.
    expect(nativeOnly({ ...taken, files: [...taken.files!, 'apps/web/src/a.test.ts'] })).toBe(true);
    expect(nativeOnly(f('fix(android): a', 'apps/android/README.md'))).toBe(false);
    expect(nativeOnly(c('fix(android): paths not read'))).toBe(false);
  });

  it("comes after everyone's changes, in a section of its own, while it's its own app", () => {
    expect(changes([...all, f('test(android): more', `${NATIVE}/A.kt`)], true)).toBe(
      [
        '### Fixes\n\n- **android:** a Keystore that answers late never costs the key\n' +
          '- **core:** tasks no longer stay hidden\n- **core:** one key per version at a handover\n' +
          '- sync at once when the network is back',
        '### Native Android app (preview)\n\nOnly in the new Android app, which installs beside the main one until it replaces it.',
        "#### Features\n\n- take the old app's tasks over on the first start\n- a store can be filled from the Capacitor app's database",
        '#### Fixes\n\n- a plan the app cannot read shows no raw text',
        '<details>\n<summary>Internal changes (1): tests, refactoring, tooling, docs</summary>\n\n- test(android): more\n\n</details>',
      ].join('\n\n'),
    );
  });

  it("after the switch its changes are everyone's, sorted in with the others", () => {
    const text = changes(all);
    expect(text).not.toContain('Native Android app');
    expect(text).toContain("- **android:** take the old app's tasks over on the first start\n");
    expect(text).toContain('- **core:** a plan the app cannot read shows no raw text\n');
  });

  it('is its own app by the ID in its gradle.properties, the one place the switch changes', () => {
    const now = readFileSync(new URL(`../../../${NATIVE_ID_FILE}`, import.meta.url), 'utf8');
    const id = /^ensydoAppId=(com\.ensydo\.(?:nativeapp|app))$/m;
    expect(now).toMatch(id);
    expect(nativeApart(now.replace(id, 'ensydoAppId=com.ensydo.nativeapp'))).toBe(true);
    expect(nativeApart(now.replace(id, 'ensydoAppId=com.ensydo.app'))).toBe(false);
    expect(nativeApart('')).toBe(false);
  });
});

describe('releaseNotes', () => {
  const info = {
    version: '0.2.0',
    sha: 'abcdef0123456789',
    prev: 'v0.1.0',
    image: 'ghcr.io/o/r',
    web: 'https://github.com/o/r',
    build: 42,
    commits: [c('feat(web): the new thing (AbCd1234)'), c('test: more')],
  };

  it('where to get it first, then the changes, then the data for tools folded at the end', () => {
    const text = releaseNotes(info);
    const at = (s: string) => text.indexOf(s);
    expect(text.startsWith('## Get Ensydo 0.2.0\n')).toBe(true);
    expect(text).toContain(`(${DOWNLOADS})`);
    expect(text).toContain('`ghcr.io/o/r:0.2.0`');
    expect(at('## Get Ensydo')).toBeLessThan(at('## Changes since v0.1.0'));
    expect(at('## Changes since v0.1.0')).toBeLessThan(at('- **web:** the new thing\n'));
    expect(at('the new thing')).toBeLessThan(at('<summary>Internal changes (1)'));
    expect(at('<summary>Internal changes')).toBeLessThan(at('<summary>Build data'));
    // The build line, which the server and Play read with /^ensydo-build: (\d+)\s*$/m, last in its fold.
    expect(text).toMatch(/Built from abcdef0123456789[\s\S]*\n\nensydo-build: 42\n\n<\/details>$/);
    expect(text.match(/^ensydo-build: (\d+)\s*$/m)?.[1]).toBe('42');
  });

  it('says the oldest Android its app runs on, when there is one', () => {
    expect(releaseNotes(info)).not.toContain('ensydo-android');
    expect(releaseNotes({ ...info, android: 26 })).toMatch(
      /\n\nensydo-android: 26\nensydo-build: 42\n\n<\/details>$/,
    );
  });

  it('without a release before it, or any commit', () => {
    const text = releaseNotes({ ...info, prev: '', commits: [] });
    expect(text).toContain('## Changes since the start\n\nNo changes.\n');
  });
});
