/**
 * What the native Android app's jobs (native-app.yml: `core`, `unit`, `apk`, `smoke`,
 * `smoke-attachments`, `smoke-words`) build from, derived from the build graphs rather than written
 * by hand (VZbYkqFI), so the pull-request plan (pr-gates.ts NATIVE_SEES) skips them only when nothing they
 * build changed:
 *
 * - the Rust crates: the closure of ROOT_CRATES over their normal and build dependencies in
 *   `cargo metadata` (not dev dependencies: a crate's tests don't go into another's build);
 * - the Gradle build: apps/android/native, the projects its settings.gradle includes from
 *   elsewhere and the files its build.gradle applies;
 * - the JavaScript: the CLI (smoke.sh's second device) and the workspace packages it depends on.
 *
 * The crates' part needs cargo, which the plan job doesn't have, so it's committed in
 * native-sees.json; the rest is read from the checkout. ci.yml's `rust-lint` (which runs on every
 * change under crates/, the only place the Rust graph can change) checks the file is current:
 *
 *   node packages/release/src/cli.ts native-sees --check   (or --write after a change)
 *
 * and native-sees.test.ts checks the Gradle and JavaScript parts and the workflow's own paths.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * The crates the native jobs build: the core the app binds (core-android.sh), the server the smoke
 * run signs in to (.github/actions/server) and the kernel the CLI embeds (ensydo-wasm/shim/build.sh).
 */
export const ROOT_CRATES = ['ensydo-core-uniffi', 'ensydo-server', 'ensydo-wasm'];

/** The CLI, the smoke run's second device, built with `pnpm --filter '@ensydo/cli...'`. */
const ROOT_JS = '@ensydo/cli';

const REPO = resolve(import.meta.dirname, '../../..');
const JSON_FILE = join(import.meta.dirname, 'native-sees.json');

interface CargoMetadata {
  workspace_members: string[];
  workspace_root: string;
  packages: {
    id: string;
    name: string;
    manifest_path: string;
    dependencies: { name: string; kind: string | null; path?: string }[];
  }[];
}

/** The ROOT_CRATES' closure as repo paths of their directories ('crates/ensydo-kernel/'), sorted. */
export function cargoClosure(meta: CargoMetadata, repo: string, roots = ROOT_CRATES): string[] {
  const members = new Set(meta.workspace_members);
  const byName = new Map(meta.packages.filter((p) => members.has(p.id)).map((p) => [p.name, p]));
  const seen = new Set<string>();
  const walk = (name: string) => {
    const p = byName.get(name);
    if (!p) throw new Error(`${name} is not a crate of the workspace`);
    if (seen.has(name)) return;
    seen.add(name);
    for (const d of p.dependencies) if (d.path && d.kind !== 'dev') walk(d.name);
  };
  roots.forEach(walk);
  return [...seen]
    .map((n) => `${relative(repo, resolve(byName.get(n)!.manifest_path, '..'))}/`)
    .sort();
}

/**
 * apps/android/native's Gradle build outside its own directory: the projects settings.gradle
 * includes from elsewhere (`project(':x').projectDir = new File(settingsDir, '…')`) and the
 * scripts any of its build files applies (`apply from: '…'`), as repo paths, sorted.
 */
export function gradleInputs(repo: string): string[] {
  const native = join(repo, 'apps/android/native');
  const out = new Set(['apps/android/native/']);
  const settings = readFileSync(join(native, 'settings.gradle'), 'utf8');
  const projectDirs = [
    ...settings.matchAll(/projectDir\s*=\s*new File\(settingsDir,\s*'([^']+)'\)/g),
  ];
  const dirs = [native, ...projectDirs.map((m) => resolve(native, m[1]!))];
  for (const m of projectDirs) out.add(`${relative(repo, resolve(native, m[1]!))}/`);
  for (const dir of dirs)
    for (const f of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
      if (!/(^|\/)build\.gradle$/.test(f) || f.split('/').includes('build')) continue;
      const text = readFileSync(join(dir, f), 'utf8');
      for (const m of text.matchAll(/apply from:\s*'([^']+)'/g)) {
        const file = relative(repo, resolve(dir, f, '..', m[1]!));
        if (!file.startsWith('apps/android/native/')) out.add(file);
      }
    }
  return [...out].sort();
}

/** ROOT_JS and the workspace packages it depends on (any kind: pnpm installs them all), sorted. */
export function jsClosure(repo: string, root = ROOT_JS): string[] {
  const dirs = new Map<string, string>();
  for (const top of ['apps', 'packages'])
    for (const d of readdirSync(join(repo, top))) {
      const pj = join(repo, top, d, 'package.json');
      if (existsSync(pj)) dirs.set(JSON.parse(readFileSync(pj, 'utf8')).name, `${top}/${d}`);
    }
  const seen = new Set<string>();
  const walk = (name: string) => {
    const dir = dirs.get(name);
    if (!dir) throw new Error(`${name} is not a workspace package under apps/ or packages/`);
    if (seen.has(dir)) return;
    seen.add(dir);
    const pj = JSON.parse(readFileSync(join(repo, dir, 'package.json'), 'utf8'));
    for (const kind of [
      'dependencies',
      'devDependencies',
      'optionalDependencies',
      'peerDependencies',
    ])
      for (const [dep, v] of Object.entries<string>(pj[kind] ?? {}))
        if (v.startsWith('workspace:')) walk(dep);
  };
  walk(root);
  return [...seen].map((d) => `${d}/`).sort();
}

export interface NativeInputs {
  crates: string[];
  gradle: string[];
  js: string[];
}

/** The committed part (the crates'), from native-sees.json. */
export function committedCrates(): string[] {
  return (JSON.parse(readFileSync(JSON_FILE, 'utf8')) as { crates: string[] }).crates;
}

/** Everything the native jobs build from, as repo paths: a directory ends in '/', a file doesn't. */
export function nativeInputs(repo = REPO, crates = committedCrates()): NativeInputs {
  return { crates, gradle: gradleInputs(repo), js: jsClosure(repo) };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A path's pattern: a directory matches what's under it, a file itself. */
export const pathPattern = (p: string) => new RegExp(`^${escape(p)}${p.endsWith('/') ? '' : '$'}`);

/**
 * The repo paths besides the build graphs': the Cargo workspace's own files (its manifest, lockfile
 * and toolchain), the scripts the jobs run from crates/dev (core-android.sh, the wasm-bindgen
 * install with its checksums), the JavaScript workspace's root files, the Dockerfile whose last
 * stage runs the server, the drawing editor's page (the web's Excalidraw, built into the app's
 * assets), the watch app's code that its unit tests run against the phone's (app/build.gradle's
 * WatchCode), Firebase's values and the check that the APK has them, the workflow and its action.
 */
export const NATIVE_FIXED = [
  'crates/Cargo.toml',
  'crates/Cargo.lock',
  'crates/rust-toolchain.toml',
  'crates/dev/',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'Dockerfile',
  'apps/web/src/lib/drawing/',
  'apps/web/dev/drawing-page.vite.config.ts',
  'apps/web/dev/drawing-page.tsconfig.json',
  'apps/web/dev/excalidraw-assets.ts',
  'apps/android/android/wear/src/main/java/com/ensydo/wear/ListenerService.kt',
  'apps/android/android/wear/src/main/java/com/ensydo/wear/Outbox.kt',
  'apps/android/android/wear/src/main/java/com/ensydo/wear/Phone.kt',
  'apps/android/android/wear/src/main/java/com/ensydo/wear/PhoneView.kt',
  'apps/android/android/wear/src/main/java/com/ensydo/wear/Repo.kt',
  'apps/android/native/app/src/play/google-services.json',
  'apps/android/scripts/check-firebase.ts',
  '.github/workflows/native-app.yml',
  'dev/mem-limit.sh',
  '.github/actions/native-server/',
  '.github/actions/upload/',
];

/** native-sees.json from `cargo metadata` (needs cargo, run from the repo). */
function generate(): string {
  const meta = JSON.parse(
    execFileSync('cargo', ['metadata', '--format-version', '1', '--locked'], {
      cwd: join(REPO, 'crates'),
      maxBuffer: 1 << 28,
    }).toString(),
  ) as CargoMetadata;
  const crates = cargoClosure(meta, REPO);
  return `${JSON.stringify(
    {
      '//': 'The crates native-app.yml builds (packages/release src/native-sees.ts): `node packages/release/src/cli.ts native-sees --write`',
      crates,
    },
    null,
    2,
  )}\n`;
}

/** `native-sees --check` (exit 1 when native-sees.json is stale) or `--write`. */
export function main(args: string[]): number {
  const want = generate();
  if (args.includes('--write')) {
    writeFileSync(JSON_FILE, want);
    return 0;
  }
  if (readFileSync(JSON_FILE, 'utf8') === want) {
    console.log(`native-sees.json is current: ${committedCrates().join(' ')}`);
    return 0;
  }
  console.error(
    `::error::packages/release/src/native-sees.json is stale: the crates the native app builds changed. Run \`node packages/release/src/cli.ts native-sees --write\` and commit it.\nwant:\n${want}`,
  );
  return 1;
}
