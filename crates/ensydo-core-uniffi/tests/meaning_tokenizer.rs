//! Search by meaning's tokenizer (rOhEQvBu) against the ids the `tokenizers` crate gave for the
//! committed corpus and texts generated from a seed (crates/dev/meaning-tokenizer: `parity
//! --fixture` wrote `fixtures/meaning/granite-cut.*`, the model's compact file cut to the rows
//! those texts look up). The large comparison (500,000 texts) is the dev tool's; this one runs in
//! CI without the model's files or the network. And a file that isn't one is refused, whatever
//! byte of it changed, never a panic.
#![expect(
    clippy::unwrap_used,
    clippy::disallowed_methods,
    clippy::indexing_slicing,
    reason = "a test reads its fixtures; a panic fails it"
)]

use ensydo_core_uniffi::meaning::tokenizer::Tokenizer;
use serde_json::Value;

const FIXTURES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/meaning");
const CORPUS: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../dev/meaning-tokenizer/corpus.txt"
);
/// The binding's model cut (`MODEL.max_tokens`).
const MAX_TOKENS: usize = 256;

fn file() -> Vec<u8> {
    std::fs::read(format!("{FIXTURES}/granite-cut.tok")).unwrap()
}

fn expected() -> Value {
    let json = std::fs::read_to_string(format!("{FIXTURES}/granite-cut.json")).unwrap();
    serde_json::from_str(&json).unwrap()
}

/// The corpus's samples, as `parity`'s `samples` makes them.
fn samples(corpus: &str) -> Vec<String> {
    let mut out: Vec<String> = corpus.lines().map(str::to_owned).collect();
    out.push(corpus.to_owned());
    out.push(String::new());
    out.push(corpus.repeat(30));
    out.push(corpus.lines().collect::<Vec<_>>().join(" ").repeat(40));
    out
}

fn ids(v: &Value) -> Vec<u32> {
    v.as_array()
        .unwrap()
        .iter()
        .map(|n| u32::try_from(n.as_u64().unwrap()).unwrap())
        .collect()
}

/// The web's cut (`embedOne`): at most `max`, the last kept.
fn cut(head: &[u32], len: usize, last: u32, max: usize) -> Vec<u32> {
    if len <= max {
        return head[..len].to_vec();
    }
    let mut out = head[..max - 1].to_vec();
    out.push(last);
    out
}

#[test]
fn the_corpus_is_encoded_as_tokenizers_encodes_it() {
    let t = Tokenizer::from_bytes(file()).unwrap();
    let corpus = std::fs::read_to_string(CORPUS).unwrap();
    let want = expected();
    let want = want["corpus"].as_array().unwrap();
    let texts = samples(&corpus);
    assert_eq!(
        texts.len(),
        want.len(),
        "the corpus changed: run parity --fixture again"
    );
    let mut truncated = 0;
    for (text, w) in texts.iter().zip(want) {
        let (len, head, tail) = (
            usize::try_from(w["len"].as_u64().unwrap()).unwrap(),
            ids(&w["head"]),
            ids(&w["tail"]),
        );
        let got = t.encode(text);
        assert_eq!(got.len(), len, "{text:?}");
        assert_eq!(got[..head.len()], head[..], "{text:?}");
        assert_eq!(got[got.len() - tail.len()..], tail[..], "{text:?}");
        let last = *tail.last().unwrap();
        assert_eq!(
            t.encode_for_model(text, MAX_TOKENS),
            cut(&head, len, last, MAX_TOKENS)
        );
        if len == 32_768 {
            truncated += 1;
        }
    }
    assert!(truncated >= 2, "the long samples reach max_length");
}

#[test]
fn generated_texts_are_encoded_as_tokenizers_encodes_them() {
    let t = Tokenizer::from_bytes(file()).unwrap();
    let want = expected();
    let generated = want["generated"].as_array().unwrap();
    assert!(generated.len() >= 500);
    for w in generated {
        let text = w["text"].as_str().unwrap();
        let want = ids(&w["ids"]);
        assert_eq!(t.encode(text), want, "{text:?}");
        let last = *want.last().unwrap();
        assert_eq!(
            t.encode_for_model(text, MAX_TOKENS),
            cut(&want, want.len(), last, MAX_TOKENS)
        );
    }
}

#[test]
fn a_short_cut_keeps_the_template() {
    let t = Tokenizer::from_bytes(file()).unwrap();
    let (bos, eos, _) = t.template();
    assert_eq!(t.encode(""), [bos, eos]);
    assert_eq!(t.encode_for_model("buy milk and bread", 2), [bos, eos]);
    assert_eq!(t.encode_for_model("buy milk and bread", 0), [bos, eos]);
    let three = t.encode_for_model("buy milk and bread", 3);
    assert_eq!((three.len(), three[0], three[2]), (3, bos, eos));
}

fn refused(bytes: Vec<u8>) -> bool {
    Tokenizer::from_bytes(bytes).is_err()
}

#[test]
fn a_file_that_isnt_one_is_refused() {
    let good = file();
    assert!(!refused(good.clone()));
    assert!(refused(Vec::new()));
    assert!(refused(good[..good.len() - 1].to_vec()), "cut short");
    let mut longer = good.clone();
    longer.push(0);
    assert!(refused(longer), "a byte too many");
    let mut magic = good.clone();
    magic[7] = b'2';
    assert!(refused(magic), "another version");
    // A size in the header one larger: the sections no longer add up to the file.
    for field in [0, 1, 2, 6] {
        let mut b = good.clone();
        let at = 8 + 4 * field;
        let n = u32::from_le_bytes(b[at..at + 4].try_into().unwrap());
        b[at..at + 4].copy_from_slice(&(n + 1).to_le_bytes());
        assert!(refused(b), "header field {field}");
    }
    // The template's ids not added tokens.
    for field in [3, 4] {
        let mut b = good.clone();
        let at = 8 + 4 * field;
        b[at..at + 4].copy_from_slice(&0_u32.to_le_bytes());
        assert!(refused(b), "header field {field}");
    }
    // Two vocabulary ids swapped keeps the file valid; two of its sorted tokens' offsets
    // swapped doesn't.
    let mut b = good.clone();
    let offsets = 8 + 7 * 4;
    let (x, y) = (offsets + 4 * 10, offsets + 4 * 11);
    let (ox, oy) = (b[x..x + 4].to_vec(), b[y..y + 4].to_vec());
    b[x..x + 4].copy_from_slice(&oy);
    b[y..y + 4].copy_from_slice(&ox);
    assert!(refused(b), "offsets out of order");
}

#[test]
fn any_changed_byte_is_refused_or_still_encodes() {
    // Every byte of the header and the sections' first rows, and a spread over the rest, set to
    // values that break sizes, order and text: refused, or a tokenizer that encodes without a
    // panic (an id changed is still a file; the SHA-256 is what pins the real one).
    let good = file();
    let corpus = std::fs::read_to_string(CORPUS).unwrap();
    let lines: Vec<&str> = corpus.lines().take(40).collect();
    let positions = (0..240).chain((240..good.len()).step_by(1009));
    for at in positions {
        for value in [0x00, 0xff] {
            if good[at] == value {
                continue;
            }
            let mut b = good.clone();
            b[at] = value;
            if let Ok(t) = Tokenizer::from_bytes(b) {
                for line in &lines {
                    let ids = t.encode_for_model(line, MAX_TOKENS);
                    assert!(ids.len() >= 2 && ids.len() <= MAX_TOKENS);
                }
            }
        }
    }
}
