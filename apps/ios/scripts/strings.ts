/**
 * Every text of the iOS app and of its share extension has its German (Localizable.xcstrings).
 * Xcode would only leave the English in; this fails on it, and on a text nothing uses any more.
 *
 *   node apps/ios/scripts/strings.ts
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** What's wrong with the texts of one folder. */
function check(folder: string): string[] {
  const app = resolve(import.meta.dirname, '..', folder);
  const code = readdirSync(app, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.swift'))
    .map((f) => readFileSync(join(app, f), 'utf8'))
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

const problems = ['Ensydo', 'EnsydoShare'].flatMap((folder) =>
  check(folder).map((problem) => `${folder}: ${problem}`),
);
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
