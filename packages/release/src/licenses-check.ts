/**
 * Every dependency that ships must be compatible with AGPL-3.0-only (docs/development.md,
 * "Dependency licenses"). `pnpm licenses:check` (CI's check) reads what ships:
 * - the npm packages of the web app, the desktop app and the extension, dev dependencies included
 *   (their builds bundle svelte, kit, bits-ui, electron, …), and the production dependencies of
 *   the server, the CLI and the shared packages;
 * - the Android app's native libraries (`apps/android/licenses.json`, Gradle's `writeLicenses`).
 * A license expression passes when one side of each OR is allowed (`AND`: both). Packages whose
 * metadata names no license get it from KNOWN (checked by hand in their license file). The Play
 * build's proprietary Google libraries (EXCEPTED) are listed apart: only the Play flavour links
 * them, the F-Droid (foss) build has none (docs/development.md, "Dependency licenses").
 * Exit 0 all compatible, 1 something isn't (each listed with where it ships).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** SPDX ids compatible with AGPL-3.0-only (permissive, weak copyleft that allows it, GPL-3.0+) */
export const ALLOWED = new Set([
  '0BSD',
  'Apache-2.0',
  'Apache-2.0 WITH LLVM-exception',
  'BlueOak-1.0.0',
  'BSD',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC0-1.0',
  'ISC',
  'MIT',
  'MIT-0',
  'MPL-2.0',
  'OFL-1.1',
  'Python-2.0',
  'Unlicense',
  'WTFPL',
  'Zlib',
  'GPL-3.0-or-later',
  'LGPL-2.1-or-later',
  'LGPL-3.0-or-later',
  'AGPL-3.0-only',
  'AGPL-3.0-or-later',
]);

/** Packages without license metadata: their license, from the license file they ship */
export const KNOWN: Record<string, string> = {
  khroma: 'MIT',
};

/** The names Gradle's license metadata uses, by SPDX id */
const ANDROID_NAMES: Record<string, string> = {
  'The Apache Software License, Version 2.0': 'Apache-2.0',
  'The Apache License, Version 2.0': 'Apache-2.0',
  'Apache License, Version 2.0': 'Apache-2.0',
  'Apache 2.0': 'Apache-2.0',
  'MIT License': 'MIT',
  'The MIT License': 'MIT',
};

/** Proprietary licenses of the Play flavour's Google libraries (not in the foss build) */
export const EXCEPTED = new Set([
  'Android Software Development Kit License',
  'ML Kit Terms of Service',
  'Play Core Software Development Kit Terms of Service',
]);

/** Whether an SPDX expression (OR, AND, WITH, parentheses) is compatible. */
export function compatible(expr: string): boolean {
  const s = expr.trim();
  if (ALLOWED.has(s) || ALLOWED.has(s.replace(/^\((.*)\)$/, '$1'))) return true;
  // Split at the top level: OR binds weaker than AND.
  const split = (op: string): string[] | null => {
    const parts: string[] = [];
    let depth = 0;
    let start = 0;
    const re = new RegExp(`\\s${op}\\s`, 'y');
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')') depth--;
      else if (depth === 0) {
        re.lastIndex = i;
        const m = re.exec(s);
        if (m) {
          parts.push(s.slice(start, i));
          start = i + m[0].length;
          i = start - 1;
        }
      }
    }
    if (!parts.length) return null;
    parts.push(s.slice(start));
    return parts;
  };
  const or = split('OR');
  if (or) return or.some(compatible);
  const and = split('AND');
  if (and) return and.every(compatible);
  if (/^\(.*\)$/.test(s)) return compatible(s.slice(1, -1));
  return false;
}

export interface Dep {
  name: string;
  license: string;
  where: string;
}

/** `pnpm licenses list --json` output (license → packages) as deps. */
export function fromPnpm(json: string, where: string): Dep[] {
  const out: Dep[] = [];
  for (const [license, pkgs] of Object.entries(
    JSON.parse(json || '{}') as Record<string, { name: string }[]>,
  ))
    for (const p of pkgs) out.push({ name: p.name, license: KNOWN[p.name] ?? license, where });
  return out;
}

/** apps/android/licenses.json's libraries as deps. */
export function fromAndroid(json: string): Dep[] {
  return (JSON.parse(json) as { name: string; license?: string }[]).map((l) => {
    const license = l.license ?? 'Unknown';
    return { name: l.name, license: ANDROID_NAMES[license] ?? license, where: 'android' };
  });
}

/** The deps that don't pass. */
export const incompatible = (deps: Dep[]) =>
  deps.filter((d) => !EXCEPTED.has(d.license) && !compatible(d.license));

function main(): number {
  const root = new URL('../../../', import.meta.url).pathname;
  const list = (dir: string, prod: boolean) =>
    execFileSync('pnpm', ['licenses', 'list', '--json', ...(prod ? ['--prod'] : [])], {
      cwd: join(root, dir),
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  const deps = [
    ...['apps/web', 'apps/desktop', 'apps/extension'].flatMap((d) => fromPnpm(list(d, false), d)),
    ...['apps/server', 'apps/cli', 'packages/core', 'packages/client'].flatMap((d) =>
      fromPnpm(list(d, true), d),
    ),
    ...fromAndroid(readFileSync(join(root, 'apps/android/licenses.json'), 'utf8')),
  ];
  const bad = incompatible(deps);
  for (const d of bad) console.log(`${d.name}: ${d.license} (${d.where})`);
  if (bad.length) {
    console.log(
      `\n${bad.length} dependency license(s) not known to be compatible with AGPL-3.0-only. Replace the package, or if its license is fine, add it to ALLOWED or KNOWN in packages/release/src/licenses-check.ts with a note.`,
    );
    return 1;
  }
  console.log(`licenses: ${deps.length} shipped dependencies, all compatible with AGPL-3.0-only`);
  return 0;
}

if (import.meta.main) process.exit(main());
