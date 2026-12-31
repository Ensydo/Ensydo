/**
 * DR-2's check (docs/decisions/2026-12-21-every-user-change-is-a-core-event.md, 1KmP4MrR): every
 * kernel function the apps call that writes is accounted for in `KERNEL_WRITES`
 * (features/manifest.ts). Run by the root's `pnpm check`; ~0.2 s, it only reads files.
 *
 *   node packages/release/src/kernel-writes.ts
 *
 * What counts as a write: a function of `@ensydo/kernel` that takes the `SyncEngine` (read from the
 * package's declarations, `packages/kernel/src/types`), unless `READS` names it, and the engine's
 * own record writes (`ENGINE_WRITES`, called as `engine.<name>(` or `engine().<name>(`). What is
 * scanned: the TypeScript and Svelte files of `SCANNED`, without unit tests and labs.
 *
 * Each such call needs an entry: `core` (the core Events it does the same as: Android sends those),
 * `webOnly` or `bookkeeping` (with the reason), or `pending` (today's direct calls, each with the
 * task that moves it onto the core). The pending ones are a ratchet: their count must equal
 * `PENDING_PIN`. Fewer: lower the pin in the same commit; more is refused (a new user change is a
 * core Event, or says why it's web-only).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

/** An Ensydo task: the 8 characters of its link (https://app.ensydo.com/t/<id>). */
type TaskId = string;

/** How a kernel write the apps make is accounted for. */
export type KernelWrite =
  /** The core Events (`<feature>::<Variant>`, crates/ensydo-core/src/features; `screens::<Variant>`, src/screens) it does the same as. */
  | { core: string[] }
  /** Only the web (or CLI) has it, and why. */
  | { webOnly: string }
  /** No change a user makes: the app's own upkeep (a sync's follow-ups, read marks, keys), and why. */
  | { bookkeeping: string }
  /** A direct call from before DR-2: the task that moves it onto a core Event, and the feature. */
  | { pending: TaskId; feature: string };

/** Where the apps' calls are looked for, from the repo's root. */
export const SCANNED = ['apps/web/src', 'apps/extension/src', 'apps/cli/src'];
/** Paths left out: unit tests, labs and their staging. */
const SKIPPED = /(\.test\.ts$|\/routes\/dev\/|\/lib\/motion-lab\/|\/node_modules\/)/;

/** Kernel functions that take the engine and only read. */
export const READS = new Set([
  'addedAs',
  'agentKeys',
  'apiKeys',
  'defaultReminder',
  'descendantIds',
  'getAgent',
  'listContacts',
  'listContent',
  'missingFiles',
  'openSpaceKey',
  'ownAvatar',
  'peekKey',
  'profileKeySettled',
  'readAttachment',
  'sealSpaceKey',
  'settingsFields',
  'trashedOf',
]);

/** The engine's methods that write records, keyed `SyncEngine.<method>` in KERNEL_WRITES. */
export const ENGINE_WRITES = [
  'write',
  'writeMany',
  'purge',
  'deleteSpace',
  'restoreBackup',
  'forgetRescued',
];

/**
 * Pending entries today: the direct calls from before DR-2. Only goes down: lower it when a call
 * moves onto a core Event.
 */
export const PENDING_PIN = 12;

/** The kernel's functions that take the engine, from its declaration files. */
export function engineFunctions(declarations: Iterable<string>): Set<string> {
  const out = new Set<string>();
  const decl =
    /export declare (?:function (\w+)(?:<[^>]*>)?\(|const (\w+): (?:<[^>]*>)?\()([\s\S]*?)\)\s*(?::|=>)/g;
  for (const text of declarations)
    for (const m of text.matchAll(decl)) if (/\bSyncEngine\b/.test(m[3]!)) out.add((m[1] ?? m[2])!);
  return out;
}

/** The value names a file imports from `@ensydo/kernel` (any entry point), and its engine writes. */
export function callsIn(text: string): string[] {
  const out = new Set<string>();
  // Imports and re-exports (a re-exported writer would be called under another module's name).
  const imports =
    /(?:import|export)\s+(type\s+)?(?:\w+\s*,\s*)?\{([^}]*)\}\s*from\s*['"]@ensydo\/kernel(?:\/[\w-]+)?['"]/g;
  for (const m of text.matchAll(imports)) {
    if (m[1]) continue;
    for (const part of m[2]!.split(',')) {
      const name = part.replace(/\/\/.*$|\/\*.*?\*\//gm, '').trim();
      if (!name || name.startsWith('type ')) continue;
      out.add(name.split(/\s+as\s+/)[0]!);
    }
  }
  const methods = new RegExp(`\\bengine(?:\\(\\))?\\??\\.(${ENGINE_WRITES.join('|')})\\(`, 'g');
  for (const m of text.matchAll(methods)) out.add(`SyncEngine.${m[1]}`);
  return [...out];
}

/**
 * A core Event `feature::Variant` exists: the variant is declared in the feature's module, or for
 * `screens::Variant` (a write that starts with a look elsewhere, such as trying a calendar's link)
 * in the screens'.
 */
export function coreEventExists(root: string, event: string): boolean {
  const [feature, variant] = event.split('::');
  if (!feature || !variant || !/^\w+$/.test(feature) || !/^[A-Z]\w*$/.test(variant)) return false;
  const dir = join(root, 'crates/ensydo-core/src/features');
  const named = new RegExp(`^\\s{4}${variant}\\b\\s*[{(,]`, 'm');
  if (feature === 'screens') {
    // That file has more enums than the Events: look only in theirs.
    const file = join(dir, '../screens/mod.rs');
    if (!existsSync(file)) return false;
    const events = /^pub enum Event \{$[\s\S]*?^\}$/m.exec(readFileSync(file, 'utf8'));
    return !!events && named.test(events[0]);
  }
  const file = [join(dir, `${feature}.rs`), join(dir, feature, 'mod.rs')].find((f) =>
    existsSync(f),
  );
  if (!file) return false;
  return named.test(readFileSync(file, 'utf8'));
}

const TASK = /^[A-Za-z0-9]{8}$/;

/**
 * What's wrong: a write with no entry, an entry no app calls any more, a malformed entry, a
 * missing core Event, the pin not matching.
 */
export function check(
  calls: Map<string, string[]>,
  writers: Set<string>,
  entries: Record<string, KernelWrite>,
  hasEvent: (event: string) => boolean,
  features: Set<string>,
  pin = PENDING_PIN,
): string[] {
  const errors: string[] = [];
  const isWrite = (name: string) =>
    name.startsWith('SyncEngine.') || (writers.has(name) && !READS.has(name));
  for (const [name, files] of [...calls].sort(([a], [b]) => a.localeCompare(b)))
    if (isWrite(name) && !entries[name])
      errors.push(
        `${name} (${files.join(', ')}) writes and isn't in KERNEL_WRITES (features/manifest.ts): ` +
          'make the change a core Event and name it (`core`), or say why it is `webOnly`',
      );
  let pending = 0;
  for (const [name, entry] of Object.entries(entries)) {
    if (!calls.has(name)) errors.push(`${name}: no app calls it any more; drop its entry`);
    else if (!isWrite(name)) errors.push(`${name}: it doesn't write; drop its entry`);
    if ('core' in entry) {
      if (!entry.core.length) errors.push(`${name}: \`core\` names no Event`);
      for (const event of entry.core)
        if (!hasEvent(event))
          errors.push(`${name}: the core has no Event ${event} (\`<feature>::<Variant>\`)`);
    } else if ('pending' in entry) {
      pending++;
      if (!TASK.test(entry.pending)) errors.push(`${name}: \`pending\` is a task's 8-character id`);
      if (!features.has(entry.feature)) errors.push(`${name}: no feature ${entry.feature}`);
    } else {
      const why = 'webOnly' in entry ? entry.webOnly : entry.bookkeeping;
      if (!why?.trim()) errors.push(`${name}: say why`);
    }
  }
  if (pending > pin)
    errors.push(
      `${pending} pending kernel writes, the pin is ${pin}: a new user change goes through a core Event (DR-2)`,
    );
  if (pending < pin)
    errors.push(
      `${pending} pending kernel writes, fewer than the pin: lower PENDING_PIN in packages/release/src/kernel-writes.ts to ${pending}`,
    );
  return errors;
}

function files(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) files(p, out);
    else if (/\.(ts|svelte)$/.test(e.name)) out.push(p);
  }
  return out;
}

/** The calls of the scanned apps under `root`: name → the files that make them. */
export function scan(root: string): Map<string, string[]> {
  const calls = new Map<string, string[]>();
  for (const dir of SCANNED)
    for (const file of files(join(root, dir))) {
      const path = relative(root, file);
      if (SKIPPED.test(`/${path}`)) continue;
      for (const name of callsIn(readFileSync(file, 'utf8')))
        calls.set(name, [...(calls.get(name) ?? []), path]);
    }
  return calls;
}

export async function main(root = process.cwd()): Promise<number> {
  const declarations = files(join(root, 'packages/kernel/src/types')).map((f) =>
    readFileSync(f, 'utf8'),
  );
  const manifest = (await import(pathToFileURL(join(root, 'features/manifest.ts')).href)) as {
    FEATURES: { id: string }[];
    KERNEL_WRITES: Record<string, KernelWrite>;
  };
  const errors = check(
    scan(root),
    engineFunctions(declarations),
    manifest.KERNEL_WRITES,
    (e) => coreEventExists(root, e),
    new Set(manifest.FEATURES.map((f) => f.id)),
  );
  for (const e of errors) console.error(`kernel-writes: ${e}`);
  return errors.length ? 1 : 0;
}

if (import.meta.main) process.exit(await main());
