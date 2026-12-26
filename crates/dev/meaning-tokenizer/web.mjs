// The web's tokenizer (@huggingface/tokenizers, as apps/web/src/lib/meaning/embed.worker.ts runs
// it) against the ids `parity --dump` wrote from the `tokenizers` crate (README.md).
//
//   node crates/dev/meaning-tokenizer/web.mjs <tokenizer.json> <tokenizer_config.json> <dump.jsonl>
//
// Prints how many texts differ, and the first few.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const [json, config, dump] = process.argv.slice(2);
if (!dump) {
  console.error('usage: web.mjs <tokenizer.json> <tokenizer_config.json> <dump.jsonl>');
  process.exit(2);
}
// The web app's copy of the library.
const web = createRequire(new URL('../../../apps/web/package.json', import.meta.url));
const mod = await import(pathToFileURL(web.resolve('@huggingface/tokenizers')).href);
const tk = mod.Tokenizer ? mod : mod.default;
const tokenizer = new tk.Tokenizer(
  JSON.parse(readFileSync(json, 'utf8')),
  JSON.parse(readFileSync(config, 'utf8')),
);

// Two known differences (README.md), counted apart from the rest:
// - added tokens with single_word set: tokenizers only takes them with no word character on
//   either side, the web's library ignores the flag;
// - bytes with no token of their own: tokenizers drops them and merges their neighbours, the
//   web's library keeps them apart.
const full = JSON.parse(readFileSync(json, 'utf8'));
const singleWord = full.added_tokens.filter((a) => a.single_word).map((a) => a.content);
// The byte-level alphabet: printable bytes stand for themselves, the rest for 256 + n.
const alphabet = [];
let shifted = 0;
for (let b = 0; b < 256; b++) {
  const own = (b >= 33 && b <= 126) || (b >= 161 && b <= 172) || b >= 174;
  alphabet.push(String.fromCodePoint(own ? b : 256 + shifted++));
}
const missing = new Set([...Array(256).keys()].filter((b) => !(alphabet[b] in full.model.vocab)));
const encoder = new TextEncoder();
const known = (text) =>
  singleWord.some((w) => text.includes(w)) || encoder.encode(text).some((b) => missing.has(b));

let n = 0;
let diffs = 0;
let others = 0;
// Split on \n only: readline also splits on U+2028 and U+2029, which JSON leaves unescaped.
for (const line of readFileSync(dump, 'utf8').split('\n')) {
  if (!line) continue;
  const { text, ids } = JSON.parse(line);
  const got = tokenizer.encode(text).ids;
  n++;
  if (got.length !== ids.length || got.some((id, i) => id !== ids[i])) {
    diffs++;
    if (known(text)) continue;
    others++;
    if (others <= 10)
      console.log(
        `difference in text ${n - 1} ${JSON.stringify(text).slice(0, 200)}:\n  tokenizers ${JSON.stringify(ids).slice(0, 300)}\n  web        ${JSON.stringify(got).slice(0, 300)}`,
      );
  }
}
console.log(
  `${n} texts: ${diffs} differ between the web's tokenizer and tokenizers, ${others} not explained by the two known differences`,
);
process.exit(others ? 1 : 0);
