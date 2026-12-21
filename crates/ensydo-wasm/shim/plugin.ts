/**
 * The shim's Vite plugin (crates/docs/wasm-shim.md): `packages/core`'s tests import the
 * core's modules as usual, and get each export from the Rust kernel (ensydo-wasm, named
 * `<module>__<export>`) where it's ported, or a stub that throws "not ported" where it isn't.
 * `shim({ app: true })` does the same for the web app built with ENSYDO_CORE=rust
 * (apps/web/vite.config.ts), with the real TS where nothing is ported (packages/kernel `runtime-browser.ts`).
 *
 * Only what a test file (or a test helper, HELPERS) imports is swapped; in the app, what code
 * outside the core (the app, packages/client) imports. The modules a stand-in
 * imports keep importing the real TS, which is what non-function exports (constants, schemas)
 * come from: data, not behaviour. SHELL lists what stays TS for the tests: what the shell, not
 * the kernel, does in the end (the server stand-in, storage, loading libsodium).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import type { Plugin } from 'vitest/config';

const here = dirname(fileURLToPath(import.meta.url));
/** packages/core/src */
export const coreSrc = resolve(here, '../../../packages/core/src');
/**
 * packages/kernel/src: @ensydo/kernel gives each core export its port itself (runtime.ts), so what
 * it imports of the core stays the real TS, as the shim's own modules' does.
 */
export const kernelSrc = resolve(here, '../../../packages/kernel/src');

/** Test code that isn't in a `.test.ts` file: not swapped, and what it imports is. */
const HELPERS = [/^test-world\.ts$/, /^fuzz\.ts$/, /^sync\/storage-cases\.ts$/, /^rust-fixtures\//];
/** Modules, or `module#export`s, that stay TS: the shell's part, or the test's stand-ins. */
const SHELL = [
  /^host\.ts$/,
  /^sodium\.ts$/,
  /^sync\/fake-server\.ts$/,
  /^sync\/storage\.ts#MemoryStorage$/,
  // The storage shell's helpers, per record, in the web's IndexedDB adapter (apps/web storage.ts)
  // and its start read: a call into the WASM for each row would be main-thread work for a few
  // property reads. The native stores use the kernel's copies (ensydo-kernel `sync::storage`,
  // `local_crypto::is_later`), which `tests/storage.rs` keeps the same as these.
  /^sync\/storage\.ts#(withStart|coldCutoff|completedAtOf|isCold|isLater|isHotRecord|commentTaskOf|parentOf|readHot)$/,
  // The page's turn between a big merge's steps (scheduler.yield or a timeout): the browser's,
  // as the kernel's engine asks its host for it (`SyncShell::pause_for_page`).
  /^sync\/engine\.ts#pauseForPage$/,
  // The reminder key kept in the device's storage for the service worker, which stays TS and
  // reads it there (`storedReminderKey`, `storedOldReminderKey`) to match a push while the app
  // is locked.
  /^reminders\.ts#(rememberReminderKey|storedReminderKey|storedOldReminderKey)$/,
  // The service worker's reminder token, with the libsodium it loaded (synchronous, in a push).
  /^keys\.ts#reminderTokenWith$/,
  // The platform's network: a calendar's fetch (URL, redirects, size) through the app's transport
  // (its tests are not-kernel/), and the API's msgpack codec on the wire.
  /^calendar-fetch\.ts$/,
  /^wire\.ts$/,
  // The platform's text and byte arrays (TextEncoder, Uint8Array), on either side of the boundary.
  /^encoding\.ts#(utf8|fromUtf8|concat)$/,
  // The backup's zip container, streamed through the platform's zip library (fflate on the web);
  // the kernel's `backup` reads and writes what goes into it.
  /^backup\.ts#(writeBackup|readBackup)$/,
];

/**
 * `module#export`s that stay TS in the web app only (`shim({ app: true })`); the core's tests and
 * the CLI still run the kernel's.
 */
const APP_SHELL: RegExp[] = [];

/**
 * Test files marked by one empty file each in `dir` (ported/, not-kernel/; their README.md): the
 * path under packages/core/src with `/` as `__` and `.<dir>` added, so pull requests that add
 * different files don't touch the same lines.
 */
export const marked = (dir: string) =>
  readdirSync(resolve(here, dir))
    .filter((name) => name.endsWith(`.${dir}`))
    .map((name) => name.slice(0, -dir.length - 1).replaceAll('__', '/'));

/**
 * Test files whose subject stays TS (SHELL, libsodium itself) or that only write fixtures
 * (not-kernel/README.md).
 */
export const NOT_KERNEL_TESTS = marked('not-kernel');

export const REAL = 'ensydo-real:';
const STUB = '\0ensydo-shim:';

export const rel = (file: string) => relative(coreSrc, file).replaceAll('\\', '/');
export const isCore = (file: string) =>
  file.startsWith(`${coreSrc}/`) && file.endsWith('.ts') && !file.endsWith('.d.ts');
export const isTest = (file: string) =>
  file.endsWith('.test.ts') || HELPERS.some((re) => re.test(rel(file)));
export const isShell = (module: string, name?: string, app = false) =>
  SHELL.some((re) => re.test(module) || (name !== undefined && re.test(`${module}#${name}`))) ||
  (app && name !== undefined && APP_SHELL.some((re) => re.test(`${module}#${name}`)));

export { portName } from './names.ts';

interface Exports {
  /** Value exports declared or imported in the module itself */
  own: string[];
  /** `export … from` statements, as written */
  from: string[];
}

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind) =>
  ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some((m) => m.kind === kind);

/** A module's value exports (types left out), read from its source. */
export function exportsOf(file: string): Exports {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
  const own: string[] = [];
  const from: string[] = [];
  const types = new Set<string>();
  for (const s of source.statements)
    if (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) types.add(s.name.text);
  for (const s of source.statements) {
    if (ts.isExportDeclaration(s)) {
      if (s.isTypeOnly) continue;
      if (s.moduleSpecifier) {
        // Written again as JS: without the type-only names.
        const spec = s.moduleSpecifier.getText(source);
        const clause = s.exportClause;
        if (!clause) from.push(`export * from ${spec};`);
        else if (ts.isNamespaceExport(clause))
          from.push(`export * as ${clause.name.getText(source)} from ${spec};`);
        else {
          const names = clause.elements
            .filter((e) => !e.isTypeOnly)
            .map(
              (e) =>
                (e.propertyName ? `${e.propertyName.getText(source)} as ` : '') +
                e.name.getText(source),
            );
          if (names.length) from.push(`export { ${names.join(', ')} } from ${spec};`);
        }
        continue;
      }
      if (s.exportClause && ts.isNamedExports(s.exportClause))
        for (const e of s.exportClause.elements)
          if (!e.isTypeOnly && !types.has((e.propertyName ?? e.name).getText(source)))
            own.push(e.name.getText(source));
      continue;
    }
    if (ts.isExportAssignment(s)) {
      own.push('default');
      continue;
    }
    if (
      !hasModifier(s, ts.SyntaxKind.ExportKeyword) ||
      hasModifier(s, ts.SyntaxKind.DeclareKeyword)
    )
      continue;
    const name = hasModifier(s, ts.SyntaxKind.DefaultKeyword) ? 'default' : undefined;
    if (ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s) || ts.isEnumDeclaration(s))
      own.push(name ?? s.name!.text);
    else if (ts.isVariableStatement(s))
      for (const d of s.declarationList.declarations)
        if (ts.isIdentifier(d.name)) own.push(d.name.text);
        else throw new Error(`${rel(file)}: destructured exports aren't supported by the shim`);
  }
  return { own: [...new Set(own)], from };
}

/** The stand-in for a core module: each export from the WASM, the real TS, or a stub. */
export function standIn(file: string, runtime: string, app = false): string {
  const module = rel(file);
  const { own, from } = exportsOf(file);
  const lines = [
    `import { port } from ${JSON.stringify(runtime)};`,
    `import * as real from ${JSON.stringify(REAL + file)};`,
    ...from,
  ];
  for (const name of own) {
    const value = isShell(module, name, app)
      ? `real[${JSON.stringify(name)}]`
      : `port(${JSON.stringify(module)}, ${JSON.stringify(name)}, real[${JSON.stringify(name)}])`;
    lines.push(
      name === 'default'
        ? `export default ${value};`
        : `const $shim$${name} = ${value};\nexport { $shim$${name} as ${name} };`,
    );
  }
  return lines.join('\n');
}

/**
 * The plugin. `app`: the web app's build (packages/kernel runtime-browser.ts loads the WASM, unported exports stay TS),
 * and every importer outside the core gets the stand-ins; else the core's tests (runtime.ts).
 * `runtime` replaces the app's loader (the CLI's tests: apps/cli/src/rust-core.ts), `keepTs` names
 * importers (outside the core) that keep the real TS (the CLI's data-check, which compares the two).
 */
export function shim({
  app = false,
  runtime: runtimeFile,
  keepTs,
}: { app?: boolean; runtime?: string; keepTs?: (importer: string) => boolean } = {}): Plugin {
  const runtime =
    runtimeFile ?? (app ? resolve(kernelSrc, 'runtime-browser.ts') : resolve(here, 'runtime.ts'));
  // The shim's own modules (the loaders, kernel.ts) import the real core.
  const swapsFor = app
    ? (importer: string) => {
        const file = importer.split('?')[0]!;
        return (
          !isCore(file) &&
          !file.startsWith(`${here}/`) &&
          !file.startsWith(`${kernelSrc}/`) &&
          file !== runtime &&
          !keepTs?.(file)
        );
      }
    : isTest;
  return {
    name: 'ensydo-shim',
    enforce: 'pre',
    // The app's service worker stays TS: Kit builds it in its own environment, and a service
    // worker may not have the loader's top-level await (it would never start).
    ...(app ? { applyToEnvironment: (env) => env.name !== 'serviceWorker' } : {}),
    async resolveId(source, importer, options) {
      if (source.startsWith(REAL)) return source.slice(REAL.length);
      if (!importer) return null;
      // @ensydo/kernel's entry points take their `port` from this build's loader (`runtime`),
      // which has loaded the WASM, rather than from their own runtime.
      if (source === '#runtime' && importer.split('?')[0]!.startsWith(`${kernelSrc}/`))
        return runtime;
      // Vitest's runner asks again for an id it has resolved, with no importer (Vite's stand-in:
      // the root's index.html): a stand-in stays itself, and what's no longer relative stays as
      // the first resolution decided.
      if (source.startsWith(STUB)) return source;
      if (importer.endsWith('.html')) return null;
      const from = importer.startsWith(STUB) ? importer.slice(STUB.length) : importer;
      const resolved = await this.resolve(source, from, { ...options, skipSelf: true });
      if (!resolved || resolved.external) return resolved;
      const file = resolved.id.split('?')[0]!;
      if (!isCore(file) || isTest(file) || isShell(rel(file))) return resolved;
      // Only a test, a helper (the app: code outside the core) or a stand-in (`export … from`)
      // gets the stand-in.
      return importer.startsWith(STUB) || swapsFor(from) ? STUB + file : resolved;
    },
    load(id) {
      return id.startsWith(STUB) ? standIn(id.slice(STUB.length), runtime, app) : null;
    },
  };
}
