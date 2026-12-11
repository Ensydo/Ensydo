// Regenerates src/lib/icons/lucide-categories.json (category -> icon names) and
// lucide-aliases.json (old name -> current name) for the icon picker and list icons.
// lucide-static has the icons and their tags, but not their categories or the names they had
// before a rename (music -> eighth-notes); those are in the Lucide repo, at the same version.
// Usage:
//   git clone --depth 1 --branch <lucide-static's version> --filter=blob:none --sparse https://github.com/lucide-icons/lucide.git /tmp/lucide
//   git -C /tmp/lucide sparse-checkout set --no-cone 'icons/*.json'
//   node scripts/lucide-categories.mjs /tmp/lucide
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const repo = process.argv[2];
if (!repo) throw new Error('Usage: node scripts/lucide-categories.mjs <lucide repo checkout>');
const require = createRequire(import.meta.url);
const known = new Set(Object.keys(require('lucide-static/icon-nodes.json')));
const categories = {};
const aliases = {};
const meta = (name) => JSON.parse(readFileSync(join(repo, 'icons', `${name}.json`), 'utf8'));
/** An icon's categories; "$extends:<icon>" takes that icon's (Lucide since ~1.80) */
const categoriesOf = (name, seen = new Set()) =>
  (meta(name).categories ?? []).flatMap((c) =>
    !c.startsWith('$extends:')
      ? [c]
      : seen.has(c)
        ? []
        : categoriesOf(c.slice('$extends:'.length), seen.add(c)),
  );
for (const file of readdirSync(join(repo, 'icons')).filter((f) => f.endsWith('.json'))) {
  const name = file.slice(0, -5);
  if (!known.has(name)) continue;
  for (const c of new Set(categoriesOf(name))) (categories[c] ??= []).push(name);
  for (const a of meta(name).aliases ?? [])
    if (!known.has(a.name ?? a)) aliases[a.name ?? a] = name;
}
const sorted = Object.fromEntries(
  Object.keys(categories)
    .sort()
    .map((c) => [c, categories[c].sort()]),
);
writeFileSync(
  new URL('../src/lib/icons/lucide-categories.json', import.meta.url),
  JSON.stringify(sorted) + '\n',
);
writeFileSync(
  new URL('../src/lib/icons/lucide-aliases.json', import.meta.url),
  JSON.stringify(Object.fromEntries(Object.entries(aliases).sort())) + '\n',
);
console.log(
  `${Object.keys(sorted).length} categories, ${known.size} icons, ${Object.keys(aliases).length} aliases`,
);
