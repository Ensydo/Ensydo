// Writes Ensydo/glyphs.json: the shapes of the app's own icons (Ensydo/Look/Icons.swift), out of
// every Lucide icon's (the native Android app's lucide.json).
// Run by scripts/build.sh: node apps/ios/scripts/glyphs.ts
import { readFileSync, writeFileSync } from 'node:fs';

const here = (path: string) => new URL(path, import.meta.url);
const lucide = JSON.parse(
  readFileSync(here('../../android/native/app/src/main/assets/lucide.json'), 'utf8'),
) as { icons: Record<string, string[]>; aliases: Record<string, string> };
const swift = readFileSync(here('../Ensydo/Look/Icons.swift'), 'utf8');

const names = [...swift.matchAll(/^ {2}case \w+ = "([a-z0-9-]+)"$/gm)].map((m) => m[1]!);
if (names.length === 0) throw new Error('no icons found in Icons.swift');
const twice = names.find((name, i) => names.indexOf(name) !== i);
if (twice) throw new Error(`Icons.swift has "${twice}" twice, which doesn't build`);
const shapes = names.map((name) => {
  const paths = lucide.icons[name] ?? lucide.icons[lucide.aliases[name] ?? ''];
  if (!paths) throw new Error(`Lucide has no icon "${name}" (Icons.swift)`);
  return [name, paths] as const;
});
writeFileSync(here('../Ensydo/glyphs.json'), JSON.stringify(Object.fromEntries(shapes)));
console.log(`glyphs.json: ${shapes.length} icons`);
