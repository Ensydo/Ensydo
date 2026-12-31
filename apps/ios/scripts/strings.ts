/**
 * Every text of the iOS app and of its extensions has its German (Localizable.xcstrings).
 * Xcode would only leave the English in; this fails on it, and on a text nothing uses any more.
 *
 *   node apps/ios/scripts/strings.ts
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ios = resolve(import.meta.dirname, '..');

/** The app's files that the widget is built with too: a list in the Xcode project. */
const shared = [
  ...(/membershipExceptions = \(([^)]*)\)/
    .exec(readFileSync(join(ios, 'Ensydo.xcodeproj/project.pbxproj'), 'utf8'))?.[1]
    ?.matchAll(/\S+\.swift/g) ?? []),
].map(([file]) => join('Ensydo', file));

/** What's wrong with the texts of one folder, whose target has the files of `more` too. */
function check(folder: string, more: string[] = []): string[] {
  const app = join(ios, folder);
  const code = readdirSync(app, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.swift'))
    .map((f) => join(folder, f))
    .concat(more)
    .map((f) => readFileSync(join(ios, f), 'utf8'))
    .join('\n');

  /** A literal as its key: `\(count) today` is `%lld today`, which of the two only Swift knows. */
  const plain = (key: string) => key.replaceAll(/%(@|lld)/g, '%');
  const literals = new Set<string>();
  for (const line of code.split('\n')) {
    if (/^\s*\/\//.test(line)) continue;
    for (const m of line.matchAll(
      /"((?:\\\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|\\[^(]|[^"\\])*)"/g,
    ))
      literals.add(
        m[1]!
          .replaceAll(/\\\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g, '\0')
          // A real percent sign is written twice in a key.
          .replaceAll('%', '%%')
          .replaceAll('\0', '%')
          .replaceAll('\\n', '\n'),
      );
  }

  const catalog = JSON.parse(readFileSync(join(app, 'Localizable.xcstrings'), 'utf8')) as {
    strings: Record<string, { localizations?: { de?: unknown } }>;
  };
  const keys = new Set(Object.keys(catalog.strings).map(plain));
  /** What a person reads starts with a capital or a number and has a small letter in it. */
  const shown = [...literals].filter(
    (l) => /^(%\S* |[A-Z])/.test(l) && /[a-z]/.test(l) && l !== 'Mark' && !l.startsWith('CFBundle'),
  );
  return [
    ...shown.filter((l) => !keys.has(l)).map((l) => `no German for "${l}"`),
    ...[...keys].filter((k) => !literals.has(k)).map((k) => `nothing uses "${k}"`),
    ...Object.entries(catalog.strings)
      .filter(([, s]) => !s.localizations?.de)
      .map(([k]) => `no German for "${k}"`),
  ];
}

const problems = [
  ...check('Ensydo').map((problem) => `Ensydo: ${problem}`),
  ...check('EnsydoShare').map((problem) => `EnsydoShare: ${problem}`),
  ...check('EnsydoWidget', shared).map((problem) => `EnsydoWidget: ${problem}`),
];
if (!shared.length) problems.push('EnsydoWidget: found none of the files it shares with the app');
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
