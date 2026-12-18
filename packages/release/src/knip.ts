/**
 * Dead code across the workspace: knip (config: knip.jsonc at the root), run by the root's
 * `pnpm check` (sG3O5Rr6). Unused files, dependencies, unlisted ones, unresolved imports and
 * duplicate exports fail outright. Unused exports and exported types are a ratchet: their counts
 * must equal the pins below. Fewer: lower the pin in the same commit. More: use the export, drop
 * the `export` or the code; raising a pin needs a reason in the commit.
 *
 *   pnpm knip   (from the repo's root; ~15 s; needs apps/web's i18n and svelte-kit sync, which
 *               `pnpm knip` and `pnpm check` run first)
 */
import { spawnSync } from 'node:child_process';

/**
 * Unused exports and exported types knip finds today: api.ts's calls no screen uses yet, and
 * install-prompt.svelte.ts's `install`
 */
export const PINS: Record<string, number> = { exports: 1, types: 0 };

interface Issue {
  file: string;
  [kind: string]: unknown;
}

/** Every finding of knip's JSON report as `kind: file: name` lines */
export function findings(report: { issues?: Issue[] }): string[] {
  const out: string[] = [];
  for (const issue of report.issues ?? [])
    for (const [kind, list] of Object.entries(issue)) {
      if (kind === 'file' || kind === 'owners' || !list || typeof list !== 'object') continue;
      // enumMembers and namespaceMembers may come as { parent: [members] }; duplicates as lists.
      const items = (Array.isArray(list) ? list : Object.values(list).flat()) as unknown[];
      for (const item of items) {
        const name = Array.isArray(item)
          ? item.map((i: { name: string }) => i.name).join(' = ')
          : (item as { name: string }).name;
        out.push(`${kind}: ${issue.file}: ${name}`);
      }
    }
  return out;
}

/** What fails: every finding of a kind without a pin, and pinned kinds off their pin */
export function problems(lines: string[], pins = PINS): string[] {
  const kind = (l: string) => l.slice(0, l.indexOf(':'));
  const out = lines.filter((l) => !(kind(l) in pins));
  for (const [k, pin] of Object.entries(pins)) {
    const found = lines.filter((l) => kind(l) === k);
    if (found.length > pin)
      out.push(
        ...found,
        `unused ${k}: ${found.length}, more than ${pin}: use them, or drop the export or the code`,
      );
    else if (found.length < pin)
      out.push(
        `unused ${k}: ${found.length}, fewer than ${pin}: lower PINS.${k} in packages/release/src/knip.ts to ${found.length}`,
      );
  }
  return out;
}

if (import.meta.main) {
  const run = spawnSync('pnpm', ['exec', 'knip', '--no-progress', '--reporter', 'json'], {
    // knip loads the server tests' vitest config, which leases a test instance: not for reading it
    // (a test run holding instance 0 made it throw, and every server test looked unused)
    env: { ...process.env, ENSYDO_TEST_LEASE: 'none' },
    encoding: 'utf8',
    maxBuffer: 64 << 20,
  });
  if (run.error || !run.stdout.trim()) {
    process.stderr.write(run.stderr || String(run.error));
    process.exit(2);
  }
  const out = problems(findings(JSON.parse(run.stdout) as { issues?: Issue[] }));
  if (out.length) {
    console.error(`knip (knip.jsonc):\n${out.join('\n')}`);
    process.exit(1);
  }
  console.log(
    `knip: no unused files or dependencies; ${PINS.exports} unused exports, ${PINS.types} unused types (the pins)`,
  );
}
