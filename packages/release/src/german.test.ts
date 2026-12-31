// The German of the web app, Android, the iPhone and the guide, against docs/german.md: what a test
// can tell without knowing German. Mails, store texts and the site's own pages are read by people.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../../..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

/** Every text of a catalog under its key: a plural's forms are texts of their own. */
type Texts = Map<string, string>;

function web(locale: string): Texts {
  const out: Texts = new Map();
  const add = (key: string, value: unknown) => {
    if (typeof value === 'string') out.set(key, value);
    else if (value && typeof value === 'object')
      for (const [k, v] of Object.entries((value as { match?: object }).match ?? value))
        add(`${key} ${k}`, v);
  };
  const all = JSON.parse(read(`apps/web/messages/${locale}.json`)) as Record<string, unknown>;
  // A message with forms is a list of one; its declarations and selectors are no texts.
  for (const [key, value] of Object.entries(all))
    add(key, Array.isArray(value) ? { match: (value[0] as { match: object }).match } : value);
  return out;
}

const RES = 'apps/android/native/app/src/main/res';
function android(folder: string): Texts {
  const out: Texts = new Map();
  const text = (s: string) =>
    s
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&quot;', '"')
      // Last: `&amp;lt;` is the text `&lt;`.
      .replaceAll('&amp;', '&')
      .replace(/\\(["'@?])/g, '$1');
  for (const file of readdirSync(join(root, RES, folder)).filter((f) => f.startsWith('strings'))) {
    // A comment is matched whole, so a text inside one isn't found.
    const entries = read(`${RES}/${folder}/${file}`).matchAll(
      /<!--[\s\S]*?-->|<(string|plurals) name="(\w+)"[^>]*>([\s\S]*?)<\/\1>/g,
    );
    for (const [, kind, key, value] of entries)
      if (kind === 'string') out.set(key!, text(value!));
      else if (kind === 'plurals')
        for (const [, form, one] of value!.matchAll(/quantity="(\w+)"[^>]*>([\s\S]*?)<\/item>/g))
          out.set(`${key} ${form}`, text(one!));
  }
  return out;
}

function ios(path: string): Texts {
  const out: Texts = new Map();
  const add = (key: string, node: unknown) => {
    if (!node || typeof node !== 'object') return;
    for (const [k, v] of Object.entries(node))
      if (k === 'value' && typeof v === 'string') out.set(key, v);
      else add(['stringUnit', 'variations', 'plural'].includes(k) ? key : `${key} ${k}`, v);
  };
  const { strings } = JSON.parse(read(path)) as {
    strings: Record<string, { localizations?: Record<string, unknown> }>;
  };
  for (const [key, entry] of Object.entries(strings)) add(key, entry.localizations?.de);
  return out;
}

const guide = (): Texts =>
  new Map(
    readdirSync(join(root, 'apps/site/src/content/guide/de'))
      .filter((f) => f.endsWith('.md'))
      .flatMap((file) =>
        read(`apps/site/src/content/guide/de/${file}`)
          // Code, links' targets and quotes around a value of the front matter aren't German; the
          // lines stay, for their numbers.
          .replace(/^(\w+: )(["'])(.*)\2$/gm, '$1$3')
          .replace(/```[\s\S]*?```|`[^`]*`|\]\([^)]*\)|<[^>]*>/g, (s) => s.replace(/[^\n]/g, ''))
          .split('\n')
          .map((line, i): [string, string] => [`${file} line ${i + 1}`, line]),
      ),
  );

const catalogs: Record<string, Texts> = {
  web: web('de'),
  Android: android('values-de'),
  iPhone: ios('apps/ios/Ensydo/Localizable.xcstrings'),
  'iPhone share sheet': ios('apps/ios/EnsydoShare/Localizable.xcstrings'),
  guide: guide(),
};

/** What German never says, and what it says instead (docs/german.md). */
const never: [RegExp, string][] = [
  [/["”]/, '„…“'],
  [/“(?=[\p{L}\d{%])/u, '„…“'],
  [/[\p{L}\d}] …/u, 'no space before …'],
  // Inside a sentence: at its start it can be "they" or "their".
  [/(?<=[\p{Ll},] )(Sie|Ihnen|Ihre?[mnrs]?)(?!\p{L})/u, 'du'],
  [/\b(Inbox|Posteingang)\b/, 'Eingang'],
  [/\bAgents\b/, 'Agenten'],
  [/\b(Telefon|Smartphone)\b/, 'Handy'],
  [/\bGewohnheit/, 'Routine'],
  [/\b(noch mal|nochmal|erneut versuchen)\b/i, 'noch einmal'],
  [/Passwort-Manager/, 'Passwortmanager'],
  [/Checklisten-Punkt/, 'Checklistenpunkt'],
  [/\bDeadline/, 'Frist'],
  [/Ende-zu-Ende verschlüsselt/, 'Ende-zu-Ende-verschlüsselt'],
  [/\bSynchronisation\b/, 'Synchronisierung'],
  [/\bBackup/, 'Sicherung'],
  [/\bButtons?\b/, 'Knopf'],
  [/\bBestwert/, 'Rekord'],
  [/\bSpur\b/, 'Stand'],
  [/\bMenschen\b/, 'Leute, Personen'],
  [/\bnicht gemacht\b(?! hat)/i, 'verworfen'],
];

/** Other apps' own words: what German says otherwise, and where (a part of the text or its key). */
const theirs: [string, string][] = [
  ['Sicherung', 'TickTick'],
  ['Sicherung', 'import-ticktick.md'],
  ['Sicherung', 'Backup-Skript'],
  ['Frist', '| Deadlines '],
];

describe('German', () => {
  it.each(Object.entries(catalogs))('uses our signs and words: %s', (_name, texts) => {
    expect(texts.size).toBeGreaterThan(5);
    const wrong = [...texts].flatMap(([key, text]) =>
      never
        .filter(([bad, good]) => {
          const other = theirs.some(([g, word]) => g === good && `${key} ${text}`.includes(word));
          return !other && bad.test(text);
        })
        .map(([, good]) => `${key}: ${text} (${good})`),
    );
    expect(wrong).toEqual([]);
  });

  it('says the same on the web and on Android where the English is the same', () => {
    // {count} and %1$d are the same gap, and a plural's forms have the same names.
    const plain = (texts: Texts): Texts =>
      new Map(
        [...texts].map(([key, text]) => [
          key.replace(/ \w+=(\w+)$/, ' $1'),
          text.replace(/\{\w+\}|%(\d\$)?[sd]/g, '#').replace(/\s+/g, ' '),
        ]),
      );
    const [webEn, webDe] = [plain(web('en')), plain(catalogs['web']!)];
    const [androidEn, androidDe] = [plain(android('values')), plain(catalogs['Android']!)];
    const same = [...androidDe.keys()].filter(
      (k) => webEn.has(k) && webEn.get(k) === androidEn.get(k),
    );
    expect(same.length).toBeGreaterThan(1000);
    const differ = same
      .filter((k) => webDe.get(k) !== androidDe.get(k))
      .map((k) => `${k}: ${webDe.get(k)} | ${androidDe.get(k)}`);
    expect(differ).toEqual([]);
  });
});
