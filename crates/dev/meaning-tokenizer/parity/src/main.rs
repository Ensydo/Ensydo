//! Search by meaning's native tokenizer against the `tokenizers` crate (../README.md).
//!
//!     parity <tokenizer.json> <compact file> [--count N] [--seed S] [--fixture <dir>]
//!            [--dump <file>]
//!
//! Encodes the committed corpus (../corpus.txt), the samples made from it ([`samples`]) and `N`
//! (default 300,000) texts generated from the seed with both, and fails on any difference: ids,
//! attention masks (all ones), the model's cut ids (`encode_for_model`), and the truncation of
//! texts longer than tokenizer.json's `max_length`. `--fixture` writes the binding's test fixture
//! (`tests/meaning_tokenizer.rs`): the compact file cut to the rows the corpus samples and the
//! first short generated texts looked up (so it encodes them exactly as the whole does), and
//! their ids from `tokenizers` (with the generated texts themselves). `--dump` writes every
//! text as a JSON line with its ids, for `web.mjs`.

#![expect(clippy::print_stdout, clippy::print_stderr, reason = "a dev tool")]

#[path = "../../../../ensydo-core-uniffi/src/meaning/tokenizer.rs"]
mod tokenizer;

use std::collections::BTreeSet;
use std::io::Write as _;
use std::time::Instant;

use tokenizer::{Seen, Tokenizer};

/// The binding's model cut (`MODEL.max_tokens`).
const MAX_TOKENS: usize = 256;

/// How many generated texts the fixture keeps, and how long they may be (bytes).
const FIXTURE_GENERATED: usize = 600;
const FIXTURE_TEXT: usize = 300;

/// A small, seeded generator (xorshift64*): the same texts on every machine.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_f491_4f6c_dd1d)
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
    fn pick<'a, T>(&mut self, xs: &'a [T]) -> &'a T {
        &xs[self.below(xs.len())]
    }
    fn chance(&mut self, percent: usize) -> bool {
        self.below(100) < percent
    }
}

/// Bits of text that tokenizers tell apart: whitespace of every kind, controls, marks, emoji,
/// apostrophes, the added tokens with and without word characters around them.
const BITS: &[&str] = &[
    " ",
    "  ",
    "   ",
    "\t",
    "\n",
    "\r\n",
    "\r",
    "\n\n",
    " \n ",
    "\u{a0}",
    "\u{2003}",
    "\u{3000}",
    "\u{200b}",
    "\u{feff}",
    "\u{202e}",
    "\u{2028}",
    "\u{85}",
    "\u{b}",
    "\u{c}",
    "\u{0}",
    "\u{1}",
    "\u{5}",
    "\u{1f}",
    "\u{7f}",
    "\u{9f}",
    "\u{301}",
    "\u{308}",
    "\u{20d7}",
    "\u{fe0f}",
    "\u{200d}",
    "\u{1f600}",
    "\u{1f44d}\u{1f3fd}",
    "\u{1f469}\u{200d}\u{1f4bb}",
    "\u{1f1e9}\u{1f1ea}",
    "\u{2764}\u{fe0f}",
    "'s",
    "'S",
    "'\u{17f}",
    "'t",
    "'RE",
    "'Ve",
    "'m",
    "'LL",
    "'d",
    "\u{2019}s",
    "'",
    "''",
    "<|endoftext|>",
    "<|startoftext|>",
    "<|return|>",
    "<|reserved_200061|>",
    "x<|reserved_200062|>",
    "<|reserved_200063|>y",
    "<|end",
    "|>",
    "<|",
    "https://example.com/a/b?c=d&e=f#g",
    "www.example.org",
    "**",
    "__",
    "`",
    "```",
    "# ",
    "- [ ] ",
    "> ",
    "|",
    "\\",
    "/",
    "//",
    "...",
    "\u{2026}",
    "\u{2014}",
    "-",
    "_",
    "123",
    "4567",
    "1234567",
    "3.14",
    "1,000",
    "\u{663}\u{664}",
    "\u{967}\u{968}",
    "\u{ff11}",
    "\u{2160}",
    "\u{bd}",
    "\u{f0000}",
    "\u{10fffd}",
    "\u{50000}",
    "\u{e0041}",
    "\u{1d400}",
    "\u{20000}",
    "\u{fffd}",
    "\u{fffe}",
    "\u{e000}",
    "\u{378}",
    "\u{1f8ff}",
    "\u{d7ff}",
    "\u{e9}",
    "e\u{301}",
    "\u{130}",
    "\u{131}",
    "\u{1e9e}",
    "\u{3a3}",
    "\u{1c5}",
    "\u{2b0}",
    "\u{1e00}",
];

/// A code point from anywhere: every plane, assigned or not (no surrogates).
fn any_char(rng: &mut Rng) -> char {
    let ranges: &[(u32, u32)] = &[
        (0x0, 0x7f),
        (0x80, 0x7ff),
        (0x800, 0xd7ff),
        (0xe000, 0xffff),
        (0x1_0000, 0x1_ffff),
        (0x2_0000, 0x3_ffff),
        (0x4_0000, 0xf_ffff),
        (0x10_0000, 0x10_ffff),
        (0x300, 0x36f),
        (0x1f300, 0x1faff),
        (0x0600, 0x06ff),
        (0x0900, 0x097f),
        (0x4e00, 0x9fff),
        (0x3040, 0x30ff),
        (0xac00, 0xd7a3),
        (0x0400, 0x04ff),
        (0x0e00, 0x0e7f),
        (0x2000, 0x206f),
    ];
    let (lo, hi) = *rng.pick(ranges);
    char::from_u32(lo + (rng.next() % u64::from(hi - lo + 1)) as u32).unwrap_or('?')
}

/// A random change of case.
fn recase(s: &str, rng: &mut Rng) -> String {
    match rng.below(4) {
        0 => s.to_uppercase(),
        1 => s.to_lowercase(),
        2 => s
            .chars()
            .map(|c| {
                if rng.chance(30) {
                    c.to_uppercase().next().unwrap_or(c)
                } else {
                    c
                }
            })
            .collect(),
        _ => s.to_owned(),
    }
}

/// One generated text.
fn generate(rng: &mut Rng, lines: &[&str]) -> String {
    match rng.below(10) {
        // Random code points.
        0 => (0..rng.below(40)).map(|_| any_char(rng)).collect(),
        // Bits only.
        1 => (0..rng.below(12)).map(|_| *rng.pick(BITS)).collect(),
        // A long text, now and then past the truncation (a few in a thousand).
        2 if rng.chance(1) => {
            let mut s = String::new();
            let target = if rng.chance(50) { 180_000 } else { 5_000 };
            while s.len() < target {
                s.push_str(rng.pick(lines));
                s.push_str(rng.pick(&[" ", "\n", "", "  "]));
            }
            s
        }
        // Lines of the corpus, mixed, recased, with bits and code points between and inside.
        _ => {
            let mut s = String::new();
            for _ in 0..1 + rng.below(3) {
                let line = recase(rng.pick(lines), rng);
                let mut chars: Vec<char> = line.chars().collect();
                for _ in 0..rng.below(4) {
                    let at = rng.below(chars.len() + 1);
                    let bit: Vec<char> = if rng.chance(70) {
                        rng.pick(BITS).chars().collect()
                    } else {
                        vec![any_char(rng)]
                    };
                    chars.splice(at..at, bit);
                }
                s.extend(chars);
                s.push_str(rng.pick(&[" ", "\n", "", "\t", "  ", "\r\n"]));
            }
            if rng.chance(10) {
                s = s.trim().to_owned();
            }
            s
        }
    }
}

/// The corpus's own samples, the fixture's: each line, all of it as one text, the empty text,
/// and two long ones past `max_length` (`tests/meaning_tokenizer.rs` builds the same).
fn samples(corpus: &str) -> Vec<String> {
    let mut out: Vec<String> = corpus.lines().map(str::to_owned).collect();
    out.push(corpus.to_owned());
    out.push(String::new());
    out.push(corpus.repeat(30));
    out.push(corpus.lines().collect::<Vec<_>>().join(" ").repeat(40));
    out
}

/// What a sample's ids are kept as in the fixture: their count, the first and the last 300.
fn summary(ids: &[u32]) -> serde_json::Value {
    let head = &ids[..ids.len().min(300)];
    let tail = &ids[ids.len().saturating_sub(300)..];
    serde_json::json!({ "len": ids.len(), "head": head, "tail": tail })
}

/// The web's cut (`embedOne`): at most `max`, the last kept.
fn cut(ids: &[u32], max: usize) -> Vec<u32> {
    if ids.len() <= max {
        return ids.to_vec();
    }
    let mut out = ids[..max - 1].to_vec();
    out.extend(ids.last());
    out
}

#[derive(Default)]
struct Rows {
    vocab: BTreeSet<usize>,
    merges: BTreeSet<usize>,
}

impl Seen for Rows {
    fn vocab(&mut self, index: usize) {
        self.vocab.insert(index);
    }
    fn merge(&mut self, index: usize) {
        self.merges.insert(index);
    }
}

/// The compact file with only `rows` (and every one-byte token): `convert.py`'s layout.
fn cut_file(t: &Tokenizer, rows: &Rows) -> Vec<u8> {
    let (n_vocab, _) = t.sizes();
    let vocab: Vec<usize> = (0..n_vocab)
        .filter(|&i| rows.vocab.contains(&i) || t.token(i).is_some_and(|b| b.len() == 1))
        .collect();
    let (bos, eos, max_length) = t.template();
    let mut blob = Vec::new();
    let mut offsets = vec![0_u32];
    for &i in &vocab {
        blob.extend_from_slice(t.token(i).unwrap());
        offsets.push(blob.len() as u32);
    }
    let mut added = Vec::new();
    for a in t.added() {
        added.extend([
            a.id,
            u32::from(a.single_word),
            blob.len() as u32,
            a.content.len() as u32,
        ]);
        blob.extend_from_slice(a.content.as_bytes());
    }
    let mut out = b"ENSYTOK1".to_vec();
    let header = [
        vocab.len() as u32,
        rows.merges.len() as u32,
        t.added().len() as u32,
        bos,
        eos,
        max_length as u32,
        blob.len() as u32,
    ];
    let words = header
        .into_iter()
        .chain(offsets)
        .chain(vocab.iter().map(|&i| t.id(i).unwrap()))
        .chain(rows.merges.iter().flat_map(|&i| t.merge_row(i).unwrap()))
        .chain(added);
    for w in words {
        out.extend_from_slice(&w.to_le_bytes());
    }
    out.extend(blob);
    out
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let flag = |name: &str| {
        args.iter()
            .position(|a| a == name)
            .map(|i| args[i + 1].clone())
    };
    let [_, json, compact, ..] = args.as_slice() else {
        eprintln!(
            "usage: parity <tokenizer.json> <compact file> [--count N] [--seed S] [--fixture <dir>] [--dump <file>]"
        );
        std::process::exit(2);
    };
    let count: usize = flag("--count").map_or(300_000, |n| n.parse().unwrap());
    let seed: u64 = flag("--seed").map_or(0x5eed_ba5e_d00d_f00d, |n| n.parse().unwrap());
    let corpus_path = concat!(env!("CARGO_MANIFEST_DIR"), "/../corpus.txt");
    let corpus = std::fs::read_to_string(corpus_path).unwrap();

    let full = tokenizers::Tokenizer::from_file(json).unwrap();
    let ours = Tokenizer::from_bytes(std::fs::read(compact).unwrap()).unwrap();

    let fixed = samples(&corpus);
    let lines: Vec<&str> = corpus.lines().filter(|l| !l.is_empty()).collect();
    let mut rng = Rng(seed);
    let mut texts = fixed.clone();
    texts.extend((0..count).map(|_| generate(&mut rng, &lines)));

    let mut dump =
        flag("--dump").map(|f| std::io::BufWriter::new(std::fs::File::create(f).unwrap()));
    let (mut diffs, mut tokens, mut long) = (0, 0, 0);
    let (mut t_full, mut t_ours, mut t_model) = (0.0, 0.0, 0.0);
    for (n, text) in texts.iter().enumerate() {
        let s = Instant::now();
        let enc = full.encode(text.as_str(), true).unwrap();
        t_full += s.elapsed().as_secs_f64();
        let want = enc.get_ids();
        let s = Instant::now();
        let got = ours.encode(text);
        t_ours += s.elapsed().as_secs_f64();
        let s = Instant::now();
        let model = ours.encode_for_model(text, MAX_TOKENS);
        t_model += s.elapsed().as_secs_f64();
        tokens += want.len();
        if want.len() >= 32_768 {
            long += 1;
        }
        let bad = got != want
            || enc.get_attention_mask().iter().any(|&m| m != 1)
            || model != cut(want, MAX_TOKENS);
        if bad {
            diffs += 1;
            if diffs <= 10 {
                eprintln!(
                    "difference in text {n} {text:?}:\n  tokenizers {want:?}\n  ours       {got:?}"
                );
            }
        }
        if let Some(d) = dump.as_mut() {
            writeln!(d, "{}", serde_json::json!({ "text": text, "ids": want })).unwrap();
        }
    }
    let n = texts.len() as f64;
    println!(
        "{} texts ({} from the corpus, {count} generated, seed {seed}), {tokens} tokens, {long} truncated: {diffs} differences",
        texts.len(),
        fixed.len()
    );
    println!(
        "per text: tokenizers {:.1} µs, ours {:.1} µs, ours cut to {MAX_TOKENS} {:.1} µs",
        t_full / n * 1e6,
        t_ours / n * 1e6,
        t_model / n * 1e6
    );

    if let Some(dir) = flag("--fixture") {
        // The generated texts it keeps, with their text: the first short ones.
        let generated: Vec<&String> = texts[fixed.len()..]
            .iter()
            .filter(|t| t.len() <= FIXTURE_TEXT)
            .take(FIXTURE_GENERATED)
            .collect();
        let mut rows = Rows::default();
        for text in fixed.iter().chain(generated.iter().copied()) {
            ours.encode_with(text, None, &mut rows);
        }
        let file = cut_file(&ours, &rows);
        let cut_tok = Tokenizer::from_bytes(file.clone()).unwrap();
        let encode = |text: &str| {
            let want = full.encode(text, true).unwrap().get_ids().to_vec();
            assert_eq!(
                cut_tok.encode(text),
                want,
                "the fixture encodes {text:?} differently"
            );
            want
        };
        let corpus_ids: Vec<_> = fixed.iter().map(|t| summary(&encode(t))).collect();
        let generated_ids: Vec<_> = generated
            .iter()
            .map(|t| serde_json::json!({ "text": t, "ids": encode(t) }))
            .collect();
        std::fs::write(format!("{dir}/granite-cut.tok"), &file).unwrap();
        let expected =
            serde_json::json!({ "seed": seed, "corpus": corpus_ids, "generated": generated_ids });
        std::fs::write(
            format!("{dir}/granite-cut.json"),
            expected.to_string() + "\n",
        )
        .unwrap();
        println!(
            "fixture: {} corpus samples, {} generated texts, {} vocabulary rows, {} merges, {} bytes",
            fixed.len(),
            generated.len(),
            cut_tok.sizes().0,
            cut_tok.sizes().1,
            file.len()
        );
    }
    if diffs > 0 {
        std::process::exit(1);
    }
}
