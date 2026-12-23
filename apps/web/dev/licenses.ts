/**
 * The open-source packages the app, the Android app and the browser extension are made of, with
 * their licenses, for Settings → About (`/licenses.json`). The web app's are what its client build
 * actually bundles (each module from node_modules, by its package), so build tools and code that's
 * left out don't show; the extension's and the Android app's npm packages are their production
 * dependencies. The Android app's native libraries come from `apps/android/licenses.json`, which
 * Gradle writes (`writeLicenses`, run by its build.sh). Workspace packages (ours) are left out.
 * The server's Rust crates (crates/ensydo-server) aren't listed.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import type { Plugin } from 'vite';

/** Where a package ships */
export type Part = 'app' | 'android' | 'extension';

export interface Package {
  name: string;
  version: string;
  license: string;
  author?: string;
  url?: string;
  /** Where its license is, when there's no text of it (the Android libraries) */
  licenseUrl?: string;
  parts: Part[];
  /** The text of its license file, as it ships it; several packages may share one (`texts`) */
  text?: number;
}
export interface Licenses {
  packages: Package[];
  texts: string[];
}

export const FILE = /^(licen[cs]e|copying|notice)([.-].*)?$/i;

/** The package root a module in node_modules belongs to */
function packageRoot(id: string): string | null {
  const path = id.split('?')[0]!.replace(/^\0/, '');
  const at = path.lastIndexOf(`${sep}node_modules${sep}`);
  if (at < 0) return null;
  const rest = path.slice(at + 14).split(sep);
  const parts = rest[0]!.startsWith('@') ? 2 : 1;
  return path.slice(0, at + 14) + rest.slice(0, parts).join(sep);
}

export function authorOf(a: unknown): string | undefined {
  if (!a) return undefined;
  if (typeof a === 'string') return a.replace(/\s*[<(].*$/, '').trim() || undefined;
  if (typeof a === 'object' && 'name' in a) return String((a as { name: unknown }).name);
  return undefined;
}

function urlOf(pkg: Record<string, unknown>): string | undefined {
  const repo = pkg.repository;
  const raw =
    (typeof pkg.homepage === 'string' && pkg.homepage) ||
    (typeof repo === 'string' ? repo : (repo as { url?: string } | undefined)?.url);
  if (!raw) return undefined;
  const url = raw
    .replace(/^git\+/, '')
    .replace(/^git:\/\//, 'https://')
    .replace(/^github:/, 'https://github.com/')
    .replace(/\.git$/, '');
  if (/^[\w-]+\/[\w.-]+$/.test(url)) return `https://github.com/${url}`;
  return /^https?:\/\//.test(url) ? url : undefined;
}

function licenseOf(pkg: Record<string, unknown>): string {
  const l = pkg.license ?? (pkg.licenses as { type?: string }[] | undefined)?.[0]?.type;
  return typeof l === 'string'
    ? l
    : typeof l === 'object' && l
      ? String((l as { type: string }).type)
      : 'Unknown';
}

/** The license a license file holds, by its well-known wording */
function guess(text: string): string | undefined {
  if (/Permission is hereby granted, free of charge/.test(text)) return 'MIT';
  if (/Apache License,?\s+Version 2\.0/.test(text)) return 'Apache-2.0';
  if (/Permission to use, copy, modify, and\/or distribute/.test(text)) return 'ISC';
  return undefined;
}

/** Reads a package's metadata and license text from its root */
export function read(root: string): (Omit<Package, 'text' | 'parts'> & { body?: string }) | null {
  const file = join(root, 'package.json');
  if (!existsSync(file)) return null;
  const pkg = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  if (typeof pkg.name !== 'string' || typeof pkg.version !== 'string') return null;
  const licenseFile = readdirSync(root).find((f) => FILE.test(f) && !/\.(js|ts|json)$/.test(f));
  const body = licenseFile ? readFileSync(join(root, licenseFile), 'utf8').trim() : undefined;
  let license = licenseOf(pkg);
  // No license in its package.json: what its license file says.
  if (license === 'Unknown' && body) license = guess(body) ?? license;
  return {
    name: pkg.name,
    version: pkg.version,
    license,
    author: authorOf(pkg.author),
    url: urlOf(pkg),
    body,
  };
}

/** A workspace package's production dependencies, as pnpm resolves them */
function pnpmRoots(filter: string): string[] {
  try {
    const out = execFileSync('pnpm', ['--filter', filter, 'licenses', 'list', '--prod', '--json'], {
      cwd: join(import.meta.dirname, '..'),
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
    }).toString();
    const groups = JSON.parse(out) as Record<string, { paths: string[] }[]>;
    return Object.values(groups).flatMap((g) => g.flatMap((p) => p.paths));
  } catch {
    return [];
  }
}

/** Their names in POMs, as SPDX */
const SPDX: [RegExp, string][] = [
  [/^(the )?apache( software)?( license)?,? (version )?2\.0$/i, 'Apache-2.0'],
  [/^mit( license)?$/i, 'MIT'],
];

/** The Android app's native libraries, as Gradle wrote them */
function androidLibraries(): Omit<Package, 'text' | 'parts'>[] {
  const file = join(import.meta.dirname, '../../android/licenses.json');
  if (!existsSync(file)) return [];
  return (JSON.parse(readFileSync(file, 'utf8')) as Omit<Package, 'text' | 'parts'>[]).map((l) => ({
    ...l,
    license: l.license
      .split(' OR ')
      .map((n) => SPDX.find(([re]) => re.test(n.trim()))?.[1] ?? n)
      .join(' OR '),
  }));
}

/** What the app credits beside the packages: what ships without being an npm package */
const EXTRA: Omit<Package, 'text'>[] = [
  {
    name: 'Inter',
    version: '4',
    license: 'OFL-1.1',
    author: 'The Inter Project Authors',
    url: 'https://rsms.me/inter/',
    parts: ['app'],
  },
];

export function collect(roots: Partial<Record<Part, Iterable<string>>>): Licenses {
  const byKey = new Map<string, Package & { body?: string }>();
  const add = (p: Omit<Package, 'text' | 'parts'> & { body?: string }, part: Part) => {
    const key = `${p.name}@${p.version}`;
    const had = byKey.get(key);
    if (had) {
      if (!had.parts.includes(part)) had.parts.push(part);
    } else byKey.set(key, { ...p, parts: [part] });
  };
  for (const [part, list] of Object.entries(roots) as [Part, Iterable<string>][]) {
    for (const root of new Set(list)) {
      const p = read(root);
      // Ours (workspace packages) aren't credited.
      if (p && !p.name.startsWith('@ensydo/')) add(p, part);
    }
  }
  for (const l of androidLibraries()) add(l, 'android');
  const inter = join(import.meta.dirname, '../static/fonts/Inter-LICENSE.txt');
  const extra = EXTRA.map((e) => ({
    ...e,
    body: e.name === 'Inter' && existsSync(inter) ? readFileSync(inter, 'utf8').trim() : undefined,
  }));
  const all = [...byKey.values(), ...extra].sort((a, b) =>
    a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
  );
  const texts: string[] = [];
  const index = new Map<string, number>();
  const packages = all.map(({ body, ...p }) => {
    if (!body) return p;
    let i = index.get(body);
    if (i === undefined) {
      i = texts.push(body) - 1;
      index.set(body, i);
    }
    return { ...p, text: i };
  });
  return { packages, texts };
}

/** Everything but the web app's client: what the other parts ship */
function others(): Partial<Record<Part, string[]>> {
  return {
    android: pnpmRoots('@ensydo/android'),
    extension: pnpmRoots('@ensydo/extension'),
  };
}

/**
 * Emits `/licenses.json` with the client build: what it bundled, and the other parts'. In dev,
 * the web app's dependencies as pnpm lists them stand in for the bundle.
 */
export function licenses(): Plugin {
  return {
    name: 'ensydo-licenses',
    configureServer(server) {
      server.middlewares.use('/licenses.json', (_req, res) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(collect({ app: pnpmRoots('@ensydo/web'), ...others() })));
      });
    },
    generateBundle() {
      if (this.environment.name !== 'client') return;
      const roots = [...this.getModuleIds()].map(packageRoot).filter((r): r is string => !!r);
      this.emitFile({
        type: 'asset',
        fileName: 'licenses.json',
        source: JSON.stringify(collect({ app: roots, ...others() })),
      });
    },
  };
}
