import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  cargoClosure,
  committedCrates,
  gradleInputs,
  jsClosure,
  nativeInputs,
} from './native-sees.ts';
import { NATIVE_SEES } from './pr-gates.ts';

const repo = resolve(import.meta.dirname, '../../..');
const sees = (f: string) => NATIVE_SEES.some((re) => re.test(f));

describe('native-sees (VZbYkqFI)', () => {
  it("the crates' closure follows normal and build dependencies, not dev ones", () => {
    const pkg = (name: string, deps: [string, string | null][]) => ({
      id: `${name}-id`,
      name,
      manifest_path: `/r/crates/${name}/Cargo.toml`,
      dependencies: deps.map(([n, kind]) => ({ name: n, kind, path: `/r/crates/${n}` })),
    });
    const meta = {
      workspace_root: '/r/crates',
      workspace_members: ['a-id', 'b-id', 'c-id', 'd-id', 'e-id'],
      packages: [
        pkg('a', [
          ['b', null],
          ['c', 'dev'],
        ]),
        pkg('b', [['d', 'build']]),
        pkg('c', []),
        pkg('d', []),
        pkg('e', [['a', null]]),
        // Not a workspace member (a registry crate): never followed.
        { id: 'serde-id', name: 'serde', manifest_path: '/x/serde/Cargo.toml', dependencies: [] },
      ],
    };
    expect(cargoClosure(meta, '/r', ['a'])).toEqual(['crates/a/', 'crates/b/', 'crates/d/']);
    expect(() => cargoClosure(meta, '/r', ['serde'])).toThrow(/not a crate of the workspace/);
  });

  it('native-sees.json lists the crates the core, the server and the CLI build from', () => {
    const crates = committedCrates();
    for (const c of [
      'ensydo-core-uniffi',
      'ensydo-core',
      'ensydo-kernel',
      'ensydo-types',
      'ensydo-server',
      'ensydo-wasm',
    ])
      expect(crates).toContain(`crates/${c}/`);
    // (Its freshness against `cargo metadata` is ci.yml rust-lint's `native-sees --check`.)
  });

  it("the Gradle build's inputs outside apps/android/native: the shared module and variables.gradle", () => {
    expect(gradleInputs(repo)).toEqual([
      'apps/android/android/shared/',
      'apps/android/android/variables.gradle',
      'apps/android/native/',
    ]);
  });

  it("the CLI's workspace packages", () => {
    const js = jsClosure(repo);
    expect(js).toContain('apps/cli/');
    expect(js).toContain('packages/kernel/');
    expect(js).not.toContain('apps/web/');
  });

  it('every repo path the native workflow and the server action name is one the plan sees', () => {
    const named = [
      '.github/workflows/native-app.yml',
      '.github/actions/server/action.yml',
      '.github/actions/native-server/action.yml',
      '.github/actions/upload/action.yml',
    ]
      .map((f) => readFileSync(join(repo, f), 'utf8'))
      .join('\n')
      // (Not the comments: they name docs and the release tooling.)
      .replace(/^\s*#.*$/gm, '')
      .match(/\b(?:apps|crates|packages)\/[\w./-]+/g)!;
    expect(named.length).toBeGreaterThan(5);
    // (`crates/target`: the build's output, in no diff.)
    const missed = named.filter(
      (p) => !p.startsWith('crates/target') && !sees(p) && !sees(`${p.replace(/\/$/, '')}/x`),
    );
    expect(missed).toEqual([]);
  });

  it('sees what the native jobs build and nothing they leave out', () => {
    const { crates, gradle, js } = nativeInputs();
    for (const p of [...crates, ...gradle, ...js])
      expect(sees(p.endsWith('/') ? `${p}x` : p)).toBe(true);
    expect(sees('crates/ensydo-core-wasm/src/lib.rs')).toBe(false);
    expect(sees('crates/ensydo-sync-e2e/tests/sync.rs')).toBe(false);
    expect(sees('crates/docs/core-pattern.md')).toBe(false);
    expect(sees('crates/deny.toml')).toBe(false);
    expect(sees('apps/web/src/lib/x.ts')).toBe(false);
    expect(sees('crates/Cargo.lock')).toBe(true);
    expect(sees('crates/dev/core-android.sh')).toBe(true);
  });
});
