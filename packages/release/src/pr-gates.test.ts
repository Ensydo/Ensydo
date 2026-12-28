import { existsSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { Selection } from './affected.ts';
import type { Tree } from './motion-gating.ts';
import {
  motionShardsFor,
  NEXT_SPECS,
  outputs,
  parseArgs,
  plan,
  shardsFor,
  verdict,
  verdictMain,
} from './pr-gates.ts';

const none: Tree = { importers: () => [] };
const sel = (specs: string[], all: string[] = []): Selection => ({
  all,
  specs: new Map(specs.map((s) => [s, ['changed']])),
});

describe('pr-gates (bCYc3fwG)', () => {
  it('shards: one job for a few specs, eight for very many or the whole suite', () => {
    expect(shardsFor('none', 0)).toEqual([]);
    expect(shardsFor('some', 1)).toEqual([1]);
    expect(shardsFor('some', 6)).toEqual([1]);
    expect(shardsFor('some', 7)).toEqual([1, 2]);
    expect(shardsFor('some', 17)).toEqual([1, 2, 3, 4]);
    expect(shardsFor('some', 32)).toEqual([1, 2, 3, 4]);
    expect(shardsFor('some', 33)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(shardsFor('all', 0)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('motion shards: all of it in four, what a change reaches in two (xDzlhfj8)', () => {
    expect(motionShardsFor({ run: false, scope: 'all' })).toEqual([]);
    expect(motionShardsFor({ run: true, scope: 'affected' })).toEqual([1, 2]);
    expect(motionShardsFor({ run: true, scope: 'all' })).toEqual([1, 2, 3, 4]);
    const full = outputs(plan([], sel([]), none, { full: true }));
    expect(full).toMatchObject({ motion_shards: '[1,2,3,4]', motion_shard_count: '4' });
  });

  it('docs only: nothing but the always-on jobs', () => {
    const p = plan(['docs/design.md', 'README.md'], sel([]), none);
    expect(p).toMatchObject({
      e2e: 'none',
      shards: [],
      screenshots: false,
      android: false,
      native: false,
      kernel_tests: false,
      rust: false,
      tokens: false,
    });
    expect(p.motion.run).toBe(false);
  });

  it('the affected specs, as Playwright filters from apps/web', () => {
    const p = plan(
      ['apps/cli/src/x.ts'],
      sel(['apps/web/e2e/b.spec.ts', 'apps/web/e2e/a.spec.ts']),
      none,
    );
    expect(p.e2e).toBe('some');
    expect(p.e2eSpecs).toEqual(['e2e/a.spec.ts', 'e2e/b.spec.ts']);
    expect(p.shards).toEqual([1]);
    // The CLI isn't something motion:check sees.
    expect(p.motion.run).toBe(false);
  });

  it('a whole-suite reason runs the whole suite', () => {
    const p = plan(['pnpm-lock.yaml'], sel(['apps/web/e2e/a.spec.ts'], ['dependencies']), none);
    expect(p.e2e).toBe('all');
    expect(p.e2eSpecs).toEqual([]);
    expect(p.shards).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('no selection (no base) runs everything', () => {
    const p = plan([], null, none);
    expect(p.e2e).toBe('all');
    expect(p.screenshots).toBe(false);
  });

  it("a shared app file: screenshots and motion's push set", () => {
    const p = plan(
      ['apps/web/src/lib/components/ui/Button.svelte'],
      sel(['apps/web/e2e/a.spec.ts']),
      none,
    );
    expect(p.screenshots).toBe(true);
    expect(p.motion).toEqual({
      run: true,
      scope: 'affected',
      surfaces: '',
      specs: 'e2e-motion/conform.spec.ts e2e-motion/motion.spec.ts',
    });
    expect(p.android).toBe(false);
  });

  it("a surface's own file narrows motion to its scenarios", () => {
    const p = plan(['apps/web/src/lib/habit-grid.ts'], sel([]), none);
    expect(p.motion).toMatchObject({ run: true, scope: 'affected', surfaces: 'habit' });
  });

  it('the emulator runs for what it sees; a change to CI itself runs every part', () => {
    expect(plan(['apps/web/src/lib/motion/runtime/layer.ts'], sel([]), none).android).toBe(true);
    expect(plan(['apps/android/package.json'], sel([]), none).android).toBe(false);
    expect(plan(['apps/android/android/wear/src/x.kt'], sel([]), none).android).toBe(false);
    const ci = plan(['.github/workflows/ci.yml'], sel([]), none);
    expect(ci.android).toBe(true);
    expect(ci.e2e).toBe('all');
    expect(plan(['.github/actions/stack/action.yml'], sel([]), none).e2e).toBe('all');
    expect(plan(['.github/workflows/nightly.yml'], sel([]), none).e2e).toBe('none');
    expect(ci.screenshots).toBe(true);
    expect(ci.motion.run).toBe(true);
  });

  it("the native app's smoke runs for the app, its shared Kotlin, the crates, the CLI and its workflow", () => {
    const native = (...changed: string[]) => plan(changed, sel([]), none).native;
    expect(native('apps/android/native/app/src/main/java/x/Driver.kt')).toBe(true);
    expect(native('apps/android/android/shared/src/x.kt')).toBe(true);
    expect(native('apps/android/android/variables.gradle')).toBe(true);
    // The watch app's side of what it says to the phone, which the unit tests run (WatchTogetherTest).
    expect(native('apps/android/android/wear/src/main/java/com/ensydo/wear/Outbox.kt')).toBe(true);
    expect(native('apps/android/android/wear/src/main/java/com/ensydo/wear/Page.kt')).toBe(false);
    expect(native('crates/ensydo-core-uniffi/src/lib.rs')).toBe(true);
    expect(native('crates/ensydo-server/src/main.rs')).toBe(true);
    expect(native('apps/cli/src/x.ts')).toBe(true);
    expect(native('packages/kernel/src/shell/sync/storage.ts')).toBe(true);
    expect(native('packages/client/src/index.ts')).toBe(true);
    expect(native('pnpm-lock.yaml')).toBe(true);
    expect(native('crates/ensydo-server/migrations/018_x.sql')).toBe(true);
    expect(native('Dockerfile')).toBe(true);
    expect(native('.github/workflows/native-app.yml')).toBe(true);
    expect(native('.github/workflows/ci.yml')).toBe(true);
    expect(native('crates/docs/core-pattern.md', 'crates/AGENTS.md')).toBe(false);
    // Crates none of the native jobs builds (native-sees.ts).
    expect(native('crates/ensydo-core-wasm/src/lib.rs', 'crates/ensydo-sync-e2e/tests/x.rs')).toBe(
      false,
    );
    expect(
      native('apps/android/store/listing.md', 'apps/web/src/lib/x.ts', 'apps/site/src/x.ts'),
    ).toBe(false);
    expect(plan(['apps/android/native/x.kt'], sel([]), none, { push: true }).native).toBe(false);
    expect(outputs(plan(['apps/cli/src/x.ts'], sel([]), none)).native).toBe('true');
  });

  it("the kernel's tests run for the kernel and the crates it builds, not the Rust server's", () => {
    const kernel = (...changed: string[]) => plan(changed, sel([]), none).kernel_tests;
    expect(kernel('packages/kernel/test/keys.test.ts')).toBe(true);
    expect(kernel('crates/ensydo-kernel/src/keys.rs')).toBe(true);
    expect(kernel('packages/kernel/src/index.ts')).toBe(true);
    expect(kernel('packages/test-support/src/fuzz.ts')).toBe(true);
    expect(kernel('crates/Cargo.lock')).toBe(true);
    expect(kernel('pnpm-lock.yaml')).toBe(true);
    expect(kernel('.github/workflows/ci.yml')).toBe(true);
    expect(kernel('crates/ensydo-server/src/main.rs')).toBe(false);
    expect(kernel('crates/docs/core-pattern.md', 'crates/AGENTS.md')).toBe(false);
    expect(kernel('apps/web/src/lib/x.ts', 'packages/release/src/x.ts')).toBe(false);
  });

  it('rust: the workspace and the migrations it embeds, CI, full runs; not a push', () => {
    const rust = (...changed: string[]) => plan(changed, sel([]), none).rust;
    expect(rust('crates/ensydo-core/tests/batch.rs')).toBe(true);
    expect(rust('crates/ensydo-server/src/main.rs')).toBe(true);
    expect(
      rust('apps/android/native/app/src/main/java/com/ensydo/nativeapp/core/CoreReaders.kt'),
    ).toBe(true);
    expect(rust('crates/Cargo.lock')).toBe(true);
    expect(rust('crates/docs/core-pattern.md')).toBe(true);
    expect(rust('crates/ensydo-server/migrations/0042_x.sql')).toBe(true);
    expect(rust('.github/workflows/ci.yml')).toBe(true);
    expect(rust('apps/web/src/lib/x.ts', 'packages/kernel/src/data/keys.ts')).toBe(false);
    expect(plan(['docs/x.md'], sel([]), none, { full: true }).rust).toBe(true);
    expect(plan(['crates/ensydo-core/src/x.rs'], sel([]), none, { push: true }).rust).toBe(false);
    expect(outputs(plan(['crates/ensydo-core/src/x.rs'], sel([]), none)).rust).toBe('true');
  });

  it('tokens: the web CSS, the tint table, the generator, its output, dependencies, CI; full runs', () => {
    const tokens = (...changed: string[]) => plan(changed, sel([]), none).tokens;
    expect(tokens('apps/web/src/routes/kit.css')).toBe(true);
    expect(tokens('apps/web/src/routes/+layout.svelte')).toBe(true);
    expect(tokens('apps/web/src/lib/tints.ts')).toBe(true);
    expect(tokens('apps/web/src/lib/motion/tokens.ts')).toBe(true);
    expect(tokens('apps/android/native/tokens/generate.ts')).toBe(true);
    expect(
      tokens('apps/android/native/app/src/main/java/com/ensydo/nativeapp/ui/tokens/Tokens.kt'),
    ).toBe(true);
    expect(tokens('package.json')).toBe(true);
    expect(tokens('pnpm-lock.yaml')).toBe(true);
    expect(tokens('.github/workflows/ci.yml')).toBe(true);
    expect(tokens('apps/web/src/routes/+page.svelte', 'apps/web/src/lib/x.ts')).toBe(false);
    expect(tokens('apps/android/native/app/src/main/java/com/ensydo/nativeapp/Main.kt')).toBe(
      false,
    );
    expect(tokens('docs/style.md')).toBe(false);
    expect(plan([], sel([]), none, { full: true }).tokens).toBe(true);
    expect(plan(['apps/web/src/routes/kit.css'], sel([]), none, { push: true }).tokens).toBe(false);
    expect(outputs(plan(['apps/web/src/routes/kit.css'], sel([]), none)).tokens).toBe('true');
  });

  it("full runs all of it, motion's bug guards too", () => {
    const p = plan([], sel([]), none, { full: true });
    expect(p).toMatchObject({
      e2e: 'all',
      screenshots: true,
      android: true,
      native: true,
      kernel_tests: true,
    });
    expect(p.motion).toEqual({ run: true, scope: 'all', surfaces: '', specs: '' });
  });

  it('outputs: strings the workflow reads, shards as JSON for its matrix', () => {
    const o = outputs(plan(['apps/cli/src/x.ts'], sel(['apps/web/e2e/a.spec.ts']), none));
    expect(o).toMatchObject({
      e2e: 'some',
      e2e_specs: 'e2e/a.spec.ts',
      e2e_shards: '[1]',
      e2e_shard_count: '1',
      motion: 'false',
      kernel_tests: 'false',
    });
    expect(Object.values(o).every((v) => !v.includes('\n'))).toBe(true);
  });

  it("main's push after the merge queue: only the always-on jobs", () => {
    const p = plan(
      ['apps/web/src/lib/x.ts', '.github/workflows/ci.yml'],
      sel(['apps/web/e2e/a.spec.ts']),
      none,
      { push: true },
    );
    expect(p).toMatchObject({
      e2e: 'none',
      shards: [],
      screenshots: false,
      android: false,
      kernel_tests: false,
    });
    expect(p.motion.run).toBe(false);
    // A full run on a push (dispatched, called by a release) is still full.
    expect(plan([], sel([]), none, { push: true, full: true }).e2e).toBe('all');
  });

  it("next's push: the core specs, the Rust workspace, the kernel's tests, the native app with its smoke run, whatever changed (cnQ53ipW)", () => {
    const p = plan(['docs/x.md'], sel([]), none, { next: true });
    expect(p).toMatchObject({
      next: true,
      e2e: 'some',
      e2eSpecs: NEXT_SPECS,
      shards: [1],
      rust: true,
      kernel_tests: true,
      native: true,
      screenshots: false,
      android: false,
    });
    expect(p.motion.run).toBe(false);
    expect(outputs(p).next).toBe('true');
    // A renamed spec would leave the shard empty and green.
    for (const f of NEXT_SPECS)
      expect(existsSync(new URL(`../../../apps/web/${f}`, import.meta.url)), f).toBe(true);
    // Every other run is planned as before.
    for (const opts of [{}, { push: true }, { full: true }, { next: true, full: true }])
      expect(outputs(plan(['docs/x.md'], sel([]), none, opts)).next).toBe('false');
    expect(plan([], sel([]), none, { next: true, full: true }).e2e).toBe('all');
  });

  it('arguments: an empty base (a full run), the map, flags anywhere', () => {
    expect(parseArgs(['', 'abc', '--map', 'm.gz', '--full'])).toEqual({
      base: '',
      head: 'abc',
      map: 'm.gz',
      full: true,
      push: false,
      next: false,
    });
    expect(parseArgs(['--push', 'b', 'h', '--map', '--odd.gz'])).toEqual({
      base: 'b',
      head: 'h',
      map: '--odd.gz',
      full: false,
      push: true,
      next: false,
    });
    expect(parseArgs(['b', 'h', '--next'])).toMatchObject({ next: true, push: false });
    expect(parseArgs([])).toMatchObject({ base: '', head: 'HEAD' });
  });

  it("gate's verdict: skipped parts pass, plan/check/image must have run", () => {
    const ok = { result: 'success' };
    const skip = { result: 'skipped' };
    expect(verdict({ plan: ok, check: ok, image: ok, e2e: skip, motion: ok })).toEqual([]);
    expect(verdict({ plan: ok, check: ok, image: ok, e2e: { result: 'failure' } })).toEqual([
      'e2e: failure',
    ]);
    expect(verdict({ plan: ok, check: ok, image: ok, motion: { result: 'cancelled' } })).toEqual([
      'motion: cancelled',
    ]);
    expect(verdict({ plan: skip, check: ok, image: ok })).toEqual(['plan: skipped']);
    // xyA6HA0a: the tests left check for jobs of their own; they must run too (test-coverage
    // skips when a shard is red, which must not read as green).
    const tests = { 'test-rust-server': ok, 'test-web': ok, 'test-rest': ok, 'test-coverage': ok };
    expect(verdict({ plan: ok, check: ok, image: ok, ...tests })).toEqual([]);
    expect(
      verdict({
        plan: ok,
        check: ok,
        image: ok,
        ...tests,
        'test-rust-server': { result: 'failure' },
        'test-coverage': skip,
      }),
    ).toEqual(['test-rust-server: failure', 'test-coverage: skipped']);
  });

  it("gate's verdict in a merge group its pull request's run already passed (krdx8s1t)", () => {
    const ok = { result: 'success' };
    const skip = { result: 'skipped' };
    const same = { result: 'success', outputs: { pr_run: '123' } };
    // Everything skipped on purpose: green.
    expect(
      verdict({ reuse: same, plan: skip, check: skip, 'test-web': skip, image: skip, e2e: skip }),
    ).toEqual([]);
    // Something that ran anyway and failed is still red.
    expect(verdict({ reuse: same, plan: skip, check: { result: 'failure' } })).toEqual([
      'check: failure',
    ]);
    // No such run (a mismatched tree): plan, check and image must run, as without it.
    const none = { result: 'success', outputs: { pr_run: '' } };
    expect(verdict({ reuse: none, plan: skip, check: ok, image: ok })).toEqual(['plan: skipped']);
    expect(verdict({ reuse: none, plan: ok, check: ok, image: ok })).toEqual([]);
    // reuse failed or skipped: every job below plan, check and image skipped with it, so red.
    expect(verdict({ reuse: { result: 'failure' }, plan: ok, check: ok, image: ok })).toEqual([
      'reuse: failure',
    ]);
    expect(verdict({ reuse: skip, plan: ok, check: ok, image: ok })).toEqual(['reuse: skipped']);
    // The same files, but the group's commit metadata failed public-check (aR7xX5FE): red although
    // everything else skipped on the reused run.
    const sameButHit = { result: 'failure', outputs: { pr_run: '123' } };
    expect(verdict({ reuse: sameButHit, plan: skip, check: skip, image: skip })).toEqual([
      'reuse: failure',
    ]);
  });
});

describe('gate-verdict', () => {
  const ok = { result: 'success' };
  const run = (needs: unknown) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const code = verdictMain({ RESULTS: JSON.stringify(needs) });
    const lines = log.mock.calls.flat().join('\n');
    log.mockRestore();
    return { code, lines };
  };

  it('green, and says which pull request run it trusted', () => {
    const reused = run({
      reuse: { result: 'success', outputs: { pr_run: '42' } },
      plan: { result: 'skipped' },
    });
    expect(reused.code).toBe(0);
    expect(reused.lines).toMatch(/run 42 passed these files/);
    expect(run({ reuse: ok, plan: ok, check: ok, image: ok }).lines).toMatch(/all green$/);
  });

  it('red on a red part, and on no parts at all', () => {
    const red = run({ reuse: ok, plan: ok, check: { result: 'failure' }, image: ok });
    expect(red.code).toBe(1);
    expect(red.lines).toMatch(/::error::red or not run: check: failure/);
    expect(run({}).lines).toMatch(/no jobs given/);
  });
});
