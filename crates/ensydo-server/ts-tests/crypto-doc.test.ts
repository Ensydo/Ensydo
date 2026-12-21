import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// docs/crypto.md (the overview) and docs/crypto-details.md (exactly as implemented) are the one
// description of the cryptography, and the docs site's two Encryption pages. Every key derivation
// context and domain string in the kernel's code has to be named in them, so a new key, slot or format
// can't land without the pages (and their diagrams) being looked at. The server's own (the keys
// it seals a session's local key and an app sign-in's token with) count too.

// The Rust kernel's (crates/ensydo-kernel: the clients' crypto) and the Rust server's sources (its
// keys for session local keys, app sign-ins).
const srcs = ['../../ensydo-kernel/src/', '../src/'].map(
  (dir) => new URL(dir, import.meta.url).pathname,
);
const pages = ['crypto.md', 'crypto-details.md'].map((name) =>
  readFileSync(new URL(`../../../docs/${name}`, import.meta.url), 'utf8'),
);
const doc = pages.join('\n');
const legacy = readFileSync(
  new URL('../../ensydo-kernel/src/legacy_labels.rs', import.meta.url),
  'utf8',
);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? sources(join(dir, e.name))
      : // Tests and their helpers (test-world.ts: older builds' keys, made up on purpose) aren't the code.
        // The Rust server's unit tests live in tests.rs and tests/ modules.
        (e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') && !e.name.startsWith('test-')) ||
          (e.name.endsWith('.rs') && e.name !== 'tests.rs' && !/\/tests(\/|$)/.test(dir))
        ? [join(dir, e.name)]
        : [],
  );
}

/** The crypto strings in the kernel's and the server's code, without comments. */
function cryptoStrings({ records = false } = {}): string[] {
  const found = new Set<string>();
  for (const file of srcs.flatMap(sources)) {
    const code = readFileSync(file, 'utf8')
      .split('\n')
      // Comments, and names of Postgres advisory locks (`ensydo admin roles`), aren't crypto.
      .filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line) && !line.includes('advisory'))
      .join('\n');
    // crypto_kdf contexts: 8 characters, `todoauth`, `ensyiden`, ...
    for (const m of code.matchAll(/['"`]((?:todo|ensy)[a-z]{4})['"`]/g)) found.add(m[1]!);
    // Domain separation strings for AAD and keyed hashes: `ensydo key blob v2 login`, `ensydo
    // fingerprint\0`, the earlier `todo …` ones still read (legacy_labels.rs), ... Record ID
    // domains (`ensydo key record`) are derivations of IDs, not keys.
    for (const m of code.matchAll(/['"`]((?:todo|ensydo) [a-z][a-z0-9 ]*?)(?:\\0|\$\{|['"`])/g))
      if (records || !m[1]!.endsWith(' record')) found.add(m[1]!.trimEnd());
  }
  return [...found].sort();
}

/**
 * The labels a text names in backticks or double quotes (`ensydo fingerprint\0`, "todo key blob v2
 * login", `ensyauth`), cut where a placeholder or `\0` starts: `ensydo contact record\0<user id>`
 * is `ensydo contact record`. Placeholders (`todo <name> record`) aren't labels.
 */
function labels(text: string, prefix: 'todo' | 'ensydo'): string[] {
  const short = prefix === 'todo' ? 'todo' : 'ensy';
  const found = new Set<string>();
  for (const m of text.matchAll(/[`"]([^`"\n]+)[`"]/g)) {
    const s = m[1]!;
    if (new RegExp(`^${short}[a-z]{4}$`).test(s)) found.add(s);
    const label = new RegExp(`^${prefix} [a-z][a-z0-9 ]*`).exec(s.split(/\\0|…|</)[0]!);
    if (label && !/[<…]/.test(label[0])) found.add(label[0].trimEnd());
  }
  return [...found].sort();
}

/** The page text outside its "Earlier labels" section, and that section. */
function earlierLabels(page: string): { outside: string; inside: string } {
  const at = page.indexOf('\n## Earlier labels\n');
  if (at < 0) return { outside: page, inside: '' };
  const end = page.indexOf('\n## ', at + 1);
  return {
    outside: page.slice(0, at) + (end < 0 ? '' : page.slice(end)),
    inside: page.slice(at, end < 0 ? undefined : end),
  };
}

describe('docs/crypto.md and docs/crypto-details.md', () => {
  it('finds the crypto strings it checks', () => {
    expect(cryptoStrings()).toEqual(
      expect.arrayContaining([
        'ensyauth',
        'ensydo key blob v2 passphrase',
        'ensydo sealed key v1',
        'todoauth',
        'todo key blob v2 passphrase',
        'todo recovery key v1',
      ]),
    );
  });

  // They're public pages (the website's /docs/encryption/ and /docs/encryption/details/) that
  // describe how things are, not how they got there: the history is in docs/decisions and git.
  it('describes the current state, without history', () => {
    const history = doc
      .split('\n')
      .filter((line) => /\b20\d\d-\d\d-\d\d\b|\bdecisions\b|older builds|user's call/i.test(line));
    expect(history).toEqual([]);
  });

  it('names every key derivation context and domain string the code uses', () => {
    expect(cryptoStrings().filter((s) => !doc.includes(s))).toEqual([]);
  });

  it('names only labels the code uses', () => {
    const known = cryptoStrings({ records: true });
    // `ensydo key blob v2 …` stands for the slots' labels: a start of one counts.
    const used = (label: string) => known.some((s) => s === label || s.startsWith(`${label} `));
    expect(labels(doc, 'ensydo')).toEqual(
      expect.arrayContaining(['ensydo view link v1', 'ensyiden']),
    );
    expect(labels(doc, 'ensydo').filter((s) => !used(s))).toEqual([]);
  });

  // todo's labels are only read (crates/ensydo-kernel legacy_labels.rs), so they belong under
  // "Earlier labels" and nowhere else, and each named there is one that file still reads.
  it('names todo\'s labels only under "Earlier labels", each one still read', () => {
    const parts = pages.map(earlierLabels);
    expect(parts.flatMap((p) => labels(p.outside, 'todo'))).toEqual([]);
    const strings = new Set(
      [...legacy.matchAll(/['"`]([^'"`\n]*?)(?:\\0|\$\{|['"`])/g)].map((m) => m[1]!.trimEnd()),
    );
    const read = (label: string) =>
      strings.has(label) ||
      // `todo ${label} record` with the label as its own string (`folded area`)
      (/^todo .+ record$/.test(label) && strings.has(label.slice(5, -7)));
    const inside = parts.flatMap((p) => labels(p.inside, 'todo'));
    expect(inside.length).toBeGreaterThan(0);
    expect(inside.filter((s) => !read(s))).toEqual([]);
  });
});
