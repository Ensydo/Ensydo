/**
 * What the native Android app ships beside its Java and Kotlin libraries (which AboutLibraries'
 * Gradle plugin lists), for Settings › About › Open-source licenses (FBi7xRUQ): the Rust crates
 * compiled into its core, and the npm packages in its assets (Mermaid with what it's built from,
 * and the Lucide icons and emoji of icons.ts), read as the web's licenses are (apps/web/dev/licenses.ts).
 *
 *   pnpm licenses:android       writes app/src/main/res/raw/bundled_libraries.json (AboutLibraries' format)
 *
 * licenses.test.ts fails when its npm packages are stale, crates/ensydo-core-uniffi/tests/licenses.rs
 * when its crates are.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { authorOf, FILE, read } from '../../../web/dev/licenses.ts';

const root = resolve(import.meta.dirname, '../../../..');
export const OUT = join(root, 'apps/android/native/app/src/main/res/raw/bundled_libraries.json');

/** The ABIs the release builds the core for (release.yml, `android-native`). */
const TARGETS = ['aarch64-linux-android', 'x86_64-linux-android'];

/** What ships as files in the APK, by the web's package of it. */
const ASSETS = ['mermaid', 'lucide-static', '@emoji-mart/data'];

export interface Bundled {
  /** `cargo:<name>@<version>` or `npm:<name>@<version>` */
  id: string;
  name: string;
  version: string;
  license: string;
  author?: string;
  url?: string;
  text?: string;
}

/** Where `name` is installed, as Node looks for it from `from`. */
function find(from: string, name: string): string | undefined {
  for (let dir = from; dir !== dirname(dir); dir = dirname(dir)) {
    const at = join(dir, 'node_modules', name);
    if (existsSync(join(at, 'package.json'))) return realpathSync(at);
  }
  return undefined;
}

/** The asset packages and their production dependencies (Mermaid's build holds them). */
export function npmLibraries(): Bundled[] {
  const web = join(root, 'apps/web');
  const todo = ASSETS.map((name) => {
    const at = find(web, name);
    if (!at) throw new Error(`No ${name}: run \`pnpm install\``);
    return at;
  });
  const seen = new Set<string>();
  const out = new Map<string, Bundled>();
  for (let dir = todo.pop(); dir; dir = todo.pop()) {
    if (seen.has(dir)) continue;
    seen.add(dir);
    const p = read(dir);
    const { dependencies = {} } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    for (const name of Object.keys(dependencies)) {
      // Types aren't shipped.
      if (name.startsWith('@types/')) continue;
      const at = find(dir, name);
      if (!at) throw new Error(`${dir}: its dependency ${name} isn't installed`);
      todo.push(at);
    }
    if (!p) continue;
    const id = `npm:${p.name}@${p.version}`;
    const { body, ...rest } = p;
    out.set(id, { ...rest, id, text: body });
  }
  return [...out.values()];
}

const cargo = (...args: string[]) =>
  execFileSync('cargo', args, {
    cwd: join(root, 'crates'),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });

interface Crate {
  name: string;
  version: string;
  license: string | null;
  license_file: string | null;
  authors: string[];
  homepage: string | null;
  repository: string | null;
  manifest_path: string;
}

/**
 * The crates compiled into `pkg` for `targets` (by default the Android core's): no dev or build
 * dependencies, no macros, none of ours. The web could list its WASM's crates with it.
 */
export function crateLibraries(pkg = 'ensydo-core-uniffi', targets = TARGETS): Bundled[] {
  const built = new Set(
    targets.flatMap((target) =>
      cargo(
        ...['tree', '--locked', '-p', pkg, '--target', target],
        ...['-e', 'normal,no-proc-macro', '--prefix', 'none', '-f', '{p}'],
      )
        .split('\n')
        .map((line) => line.split(' ').slice(0, 2).join(' '))
        .filter((line) => line && !line.startsWith('ensydo-')),
    ),
  );
  const { packages } = JSON.parse(cargo('metadata', '--locked', '--format-version', '1')) as {
    packages: Crate[];
  };
  return packages
    .filter((p) => built.has(`${p.name} v${p.version}`))
    .map((p) => {
      const dir = dirname(p.manifest_path);
      const files = readdirSync(dir).filter((f) => FILE.test(f));
      const text = files
        .sort()
        .map((f) => readFileSync(join(dir, f), 'utf8').trim())
        .join('\n\n');
      return {
        id: `cargo:${p.name}@${p.version}`,
        name: p.name,
        version: p.version,
        // Cargo's old spelling of OR.
        license: p.license?.replaceAll('/', ' OR ') ?? 'Unknown',
        author: authorOf(p.authors[0]),
        url: p.homepage ?? p.repository ?? undefined,
        text: text || undefined,
      };
    });
}

/** The libraries as AboutLibraries reads them; several may share a license's text. */
export function aboutLibraries(bundled: Bundled[]): string {
  const licenses: Record<string, { name: string; content: string; hash: string; url?: string }> =
    {};
  const libraries = [...bundled]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((l) => {
      const content = l.text?.replaceAll('\r\n', '\n') ?? '';
      const hash = createHash('sha256')
        .update(`${l.license}\n${content}`)
        .digest('hex')
        .slice(0, 16);
      // A package without a license file: its license's page stands in.
      const url = content ? undefined : `https://spdx.org/licenses/${l.license}.html`;
      licenses[hash] = { name: l.license, content, hash, url };
      return {
        uniqueId: l.id,
        artifactVersion: l.version,
        name: l.name,
        developers: l.author ? [{ name: l.author }] : [],
        website: l.url,
        licenses: [hash],
      };
    });
  return `${JSON.stringify({ libraries, licenses }, null, 1)}\n`;
}

if (import.meta.main) {
  const all = [...npmLibraries(), ...crateLibraries()];
  writeFileSync(OUT, aboutLibraries(all));
  console.log(`${all.length} libraries → ${OUT}`);
}
