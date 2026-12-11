// Lists the Lucide icons src/lib/icons/lucide-keywords.<lang>.json has no search words for yet
// (after a Lucide update), with their English tags, and drops icons Lucide no longer has. Write
// the missing words (lowercase, 2-6 per icon, what someone would type to find it) into the file,
// e.g. by handing this list to Claude. Usage: node scripts/lucide-keywords.mjs de
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const lang = process.argv[2] ?? 'de';
const require = createRequire(import.meta.url);
const nodes = require('lucide-static/icon-nodes.json');
const tags = require('lucide-static/tags.json');
const file = new URL(`../src/lib/icons/lucide-keywords.${lang}.json`, import.meta.url);
const words = JSON.parse(readFileSync(file, 'utf8'));
const kept = Object.fromEntries(Object.entries(words).filter(([name]) => name in nodes));
if (Object.keys(kept).length < Object.keys(words).length)
  writeFileSync(file, JSON.stringify(kept, null, 2) + '\n');
const missing = Object.keys(nodes).filter((name) => !(name in kept));
for (const name of missing) console.log(`${name}: ${(tags[name] ?? []).join(', ')}`);
console.error(`${missing.length} icons without ${lang} words`);
