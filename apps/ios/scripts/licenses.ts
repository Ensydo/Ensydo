// Writes Ensydo/licenses.json: the open-source packages in the app and their licenses' texts, for
// Settings › About › Open-source licenses. Out of the native Android app's list (`pnpm
// licenses:android`): the Rust core's crates, the same core here, Lucide's icons, and Mermaid with what it's built from; and those of
// the drawing editor's page, once scripts/drawing.sh built it.
// Run by scripts/build.sh: node apps/ios/scripts/licenses.ts
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

type Library = {
  uniqueId: string;
  artifactVersion: string;
  name: string;
  developers: { name: string }[];
  licenses: string[];
};
const here = (path: string) => new URL(path, import.meta.url);
const all = JSON.parse(
  readFileSync(here('../../android/native/app/src/main/res/raw/bundled_libraries.json'), 'utf8'),
) as {
  libraries: Library[];
  licenses: Record<string, { name: string; content: string; url?: string }>;
};

/** Only in Android's core: the model that reads tasks on the device, and Linux's own numbers. */
const androidOnly = /^cargo:(ort|ort-sys|linux-raw-sys)@/;
const libraries = all.libraries.filter(
  ({ uniqueId: id }) =>
    /^(cargo:|rust:|npm:(?!@emoji-mart\/data@))/.test(id) && !androidOnly.test(id),
);
for (const kind of ['cargo:', 'rust:', 'npm:lucide-static@', 'npm:mermaid@']) {
  if (!libraries.some((l) => l.uniqueId.startsWith(kind))) throw new Error(`no ${kind} package`);
}
/** Its paragraphs' lines joined: a phone breaks them where it needs to. */
const unwrapped = (text: string) =>
  text
    .split(/\n[ \t]*\n\s*/)
    .map((p) => p.trim().replace(/[ \t]*\n(?!\s*([-*•]|\d+\.|Copyright)\s)\s*/g, ' '))
    .join('\n\n');
const texts: Record<string, { name: string; text: string; url?: string }> = {};
const packages = libraries.map((l) => {
  for (const id of l.licenses) {
    const license = all.licenses[id];
    // A few packages come without the text: the page links to it.
    if (!license?.content && !license?.url) throw new Error(`${l.uniqueId} has no license text`);
    texts[id] = { name: license.name, text: unwrapped(license.content), url: license.url };
  }
  return {
    id: l.uniqueId,
    name: l.name,
    version: l.artifactVersion,
    by: l.developers.map((d) => d.name).join(', '),
    licenses: l.licenses,
  };
});
// @feature:attachments.drawing
const page = here('../build/drawing-page/license.json');
if (existsSync(page)) {
  type Bundled = { name: string; version: string; identifier: string | null; text?: string };
  for (const { name, version, identifier, text } of JSON.parse(
    readFileSync(page, 'utf8'),
  ) as Bundled[]) {
    const id = `npm:${name}@${version}`;
    // Mermaid is built from it too.
    if (packages.some((p) => p.id === id)) continue;
    // Its package.json doesn't say.
    const license = identifier ?? (name === 'fuzzy' ? 'MIT' : null);
    if (!license) throw new Error(`${id} has no license`);
    const plain = text?.trim();
    // Without the text, as above.
    const url = plain ? undefined : `https://www.npmjs.com/package/${name}/v/${version}`;
    const key = createHash('sha256')
      .update(`${license} ${url ?? plain}`)
      .digest('hex')
      .slice(0, 16);
    texts[key] = { name: license, text: unwrapped(plain ?? ''), url };
    packages.push({ id, name, version, by: '', licenses: [key] });
  }
}
packages.sort((a, b) => a.name.localeCompare(b.name, 'en') || a.id.localeCompare(b.id, 'en'));
writeFileSync(here('../Ensydo/licenses.json'), JSON.stringify({ packages, licenses: texts }));
console.log(`licenses.json: ${packages.length} packages`);
