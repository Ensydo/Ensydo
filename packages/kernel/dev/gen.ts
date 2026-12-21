/**
 * Writes @ensydo/kernel's entry points (src/<entry>.ts, docs/decisions/2026-12-21-no-typescript-core.md):
 * for each of packages/core's entry points, the same value exports, each typed as the core's and
 * taken from the Rust kernel (ensydo-wasm, through `runtime.ts`), and the core's types. Each export
 * is filed under what it is today: on the kernel (ensydo-wasm exports its port), the shell's
 * (plugin.ts SHELL: stays TS by design, moves out of the core), not ported yet, or data (constants,
 * schemas, error classes). The last three are the list phase 2 works through.
 *
 * Reads the core's sources with the TS checker and ensydo-wasm's exports from the WASM build's
 * declarations (crates/target/shim-pkg/ensydo_wasm.d.ts: crates/ensydo-wasm/shim/build.sh).
 *
 * Usage: `node packages/kernel/dev/gen.ts [--check]` (--check: fail if a file would change; CI's
 * `shim` job).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { argv, exit } from 'node:process';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';
import ts from 'typescript';
import { coreSrc, isShell, portName } from '../../../crates/ensydo-wasm/shim/plugin.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../../..');
const out = join(here, '../src');
const dts = join(root, 'crates/target/shim-pkg/ensydo_wasm.d.ts');

/**
 * The core's entry points the apps import (packages/core/package.json `exports`), but its test
 * support (`storage-cases`, `fake-server`, `fuzz`), which moves to a test package, not the kernel.
 */
const TEST_SUPPORT = new Set(['./storage-cases', './fake-server', './fuzz']);

/** What an export is today, in the order the generated file lists them. */
const SECTIONS = {
  kernel: 'On the kernel: ensydo-wasm exports its port.',
  shell: "The shell's (plugin.ts SHELL): stays TS by design, and moves out of the core.",
  todo: 'Not ported yet: runs as TS until ensydo-wasm exports its port.',
  data: 'Data: constants, schemas and error classes, passed through as they are.',
} as const;
type Section = keyof typeof SECTIONS;

interface Export {
  name: string;
  /** The declaring module, under packages/core/src. */
  module: string;
  /** Its name there (`export { a as b }`). */
  original: string;
  section: Section;
  isClass: boolean;
}

function wasmNames(): Set<string> {
  if (!existsSync(dts))
    throw new Error(
      `${relative(root, dts)} is missing: build the WASM first (crates/ensydo-wasm/shim/build.sh)`,
    );
  const names = new Set<string>();
  for (const m of readFileSync(dts, 'utf8').matchAll(/^export (?:function|class|const) (\w+)/gm))
    names.add(m[1]!);
  return names;
}

function entries(): [string, string][] {
  const pkg = JSON.parse(readFileSync(join(coreSrc, '../package.json'), 'utf8')) as {
    exports: Record<string, string>;
  };
  return Object.entries(pkg.exports)
    .filter(([key]) => !TEST_SUPPORT.has(key))
    .map(([key, file]) => [key, join(coreSrc, '..', file)]);
}

function collect(program: ts.Program, file: string, ports: Set<string>): Export[] {
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file)!;
  const symbol = checker.getSymbolAtLocation(source)!;
  const result: Export[] = [];
  for (const exported of checker.getExportsOfModule(symbol)) {
    const target =
      exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
    if (!(target.flags & ts.SymbolFlags.Value)) continue;
    const decl = target.valueDeclaration ?? target.declarations?.[0];
    if (!decl) continue;
    const module = relative(coreSrc, decl.getSourceFile().fileName).replaceAll('\\', '/');
    const original = target.name === 'default' ? exported.name : target.name;
    const isClass = !!(target.flags & ts.SymbolFlags.Class);
    const key = portName(module, original);
    const type = checker.getTypeOfSymbolAtLocation(target, decl);
    const callable =
      type.getCallSignatures().length > 0 || type.getConstructSignatures().length > 0;
    // An object of functions (`legacyRecordIds`), swapped function by function.
    const methods =
      !callable &&
      ts.isVariableDeclaration(decl) &&
      !!decl.initializer &&
      ts.isObjectLiteralExpression(decl.initializer) &&
      type.getProperties().length > 0 &&
      type
        .getProperties()
        .every((p) => checker.getTypeOfSymbolAtLocation(p, decl).getCallSignatures().length > 0);
    const isError =
      isClass &&
      checker
        .getBaseTypes(checker.getDeclaredTypeOfSymbol(target) as ts.InterfaceType)
        .some(function extendsError(t): boolean {
          if (t.symbol?.name === 'Error') return true;
          return t.isClassOrInterface() && checker.getBaseTypes(t).some(extendsError);
        });
    let section: Section;
    if (isShell(module, original)) section = 'shell';
    else if (ports.has(key) || (methods && [...ports].some((n) => n.startsWith(`${key}_`))))
      section = 'kernel';
    else if (isError || (!callable && !methods)) section = 'data';
    else section = 'todo';
    result.push({ name: exported.name, module, original, section, isClass });
  }
  return result.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function render(spec: string, exports: Export[]): string {
  const lines = [
    `// Generated by packages/kernel/dev/gen.ts from ${spec}'s exports and ensydo-wasm's: don't edit.`,
    "// The core's API on the Rust kernel (docs/decisions/2026-12-21-no-typescript-core.md).",
    `import * as core from '${spec}';`,
    "import { port } from './runtime';",
    '',
    `export type * from '${spec}';`,
  ];
  for (const [section, title] of Object.entries(SECTIONS)) {
    const these = exports.filter((e) => e.section === section);
    if (!these.length) continue;
    lines.push('', `// ${title}`);
    for (const e of these) {
      lines.push(
        `export const ${e.name}: typeof core.${e.name} = /* @__PURE__ */ port('${e.module}', '${e.original}', core.${e.name});`,
      );
      if (e.isClass) lines.push(`export type ${e.name} = core.${e.name};`);
    }
  }
  return `${lines.join('\n')}\n`;
}

const check = argv.includes('--check');
const ports = wasmNames();
const list = entries();
const program = ts.createProgram(
  list.map(([, file]) => file),
  ts.parseJsonConfigFileContent(
    ts.readConfigFile(join(coreSrc, '../tsconfig.json'), (f) => ts.sys.readFile(f)).config,
    ts.sys,
    join(coreSrc, '..'),
  ).options,
);
const stale: string[] = [];
const counts: Record<Section, number> = { kernel: 0, shell: 0, todo: 0, data: 0 };
for (const [key, file] of list) {
  const spec = key === '.' ? '@ensydo/core' : `@ensydo/core/${key.slice(2)}`;
  const name = key === '.' ? 'index.ts' : `${key.slice(2)}.ts`;
  const exports = collect(program, file, ports);
  for (const e of exports) counts[e.section]++;
  const path = join(out, name);
  const text = await format(render(spec, exports), {
    ...(await resolveConfig(path)),
    filepath: path,
  });
  const old = existsSync(path) ? readFileSync(path, 'utf8') : '';
  if (old === text) continue;
  if (check) stale.push(relative(root, path));
  else writeFileSync(path, text);
}
console.log(
  `@ensydo/kernel: ${counts.kernel} on the kernel, ${counts.shell} the shell's, ${counts.todo} not ported, ${counts.data} data`,
);
if (stale.length) {
  console.error(`Stale (run node packages/kernel/dev/gen.ts): ${stale.join(', ')}`);
  exit(1);
}
