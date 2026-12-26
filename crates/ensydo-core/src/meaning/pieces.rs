//! What search by meaning reads of a task (`apps/web/src/lib/meaning/chunks.ts`; RDDu4kBq,
//! "Decided"): its title, its description in pieces of ~160 words (5 at most), its checklist lines
//! and the text read from its attachments (on the task and its comments). Each piece gets its own
//! vector; a task's match is its best piece's. Comments aren't read (only what they attach).

use ensydo_kernel::tasks::Obj;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::screens::search::plain_markdown;

/// `PIECE_WORDS`: words per piece, ~200 tokens, within the model's 256.
pub const PIECE_WORDS: usize = 160;
/// `MAX_BODY`
const MAX_BODY: usize = 5;
/// `MAX_CHECKLIST`
const MAX_CHECKLIST: usize = 2;
/// `MAX_FILES`
const MAX_FILES: usize = 2;

/// `PieceKind`: where a piece of a task's text comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PieceKind {
    /// The title.
    Title,
    /// A piece of the description.
    Body,
    /// The checklist's lines.
    Checklist,
    /// Text read from its attachments.
    File,
}

/// A piece of a task that gets a vector.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Piece {
    /// Where it's from.
    pub kind: PieceKind,
    /// Its text.
    pub text: String,
    /// The file's name, when the pieces are one file's.
    pub name: Option<String>,
}

/// `pieces`: `text` in pieces of [`PIECE_WORDS`] words, `most` of them at most.
#[must_use]
pub fn pieces(text: &str, most: usize) -> Vec<String> {
    let words: Vec<&str> = text.split_whitespace().collect();
    words
        .chunks(PIECE_WORDS)
        .take(most)
        .map(|w| w.join(" "))
        .collect()
}

/// The objects in `o[key]`.
fn objects<'a>(o: &'a Obj, key: &str) -> impl Iterator<Item = &'a Obj> {
    o.get(key)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
}

/// A string field, `""` when there's none.
fn text<'a>(o: &'a Obj, key: &str) -> &'a str {
    o.get(key).and_then(Value::as_str).unwrap_or("")
}

/// `taskPieces`: the pieces of a task that get a vector, in their rows' order, the title first:
/// what a related task matched by (a hit's `row`).
#[must_use]
pub fn task_pieces(task: &Obj) -> Vec<Piece> {
    let head = text(task, "title").trim();
    let lines = objects(task, "checklist")
        .map(|i| text(i, "text").trim())
        .filter(|t| !t.is_empty())
        .collect::<Vec<_>>()
        .join("; ");
    let read: Vec<&Obj> = std::iter::once(task)
        .chain(objects(task, "comments"))
        .flat_map(|x| objects(x, "attachments"))
        .filter(|a| !text(a, "text").trim().is_empty())
        .collect();
    let files = read
        .iter()
        .map(|a| text(a, "text").trim())
        .collect::<Vec<_>>()
        .join(" ");
    let name = match read.as_slice() {
        [one] => one.get("name").and_then(Value::as_str).map(str::to_owned),
        _ => None,
    };
    let piece = |kind, text, name: Option<String>| Piece { kind, text, name };
    let mut out = Vec::new();
    if !head.is_empty() {
        out.push(piece(PieceKind::Title, head.to_owned(), None));
    }
    let body = plain_markdown(text(task, "body"));
    out.extend(
        pieces(&body, MAX_BODY)
            .into_iter()
            .map(|t| piece(PieceKind::Body, t, None)),
    );
    out.extend(
        pieces(&lines, MAX_CHECKLIST)
            .into_iter()
            .map(|t| piece(PieceKind::Checklist, t, None)),
    );
    out.extend(
        pieces(&files, MAX_FILES)
            .into_iter()
            .map(|t| piece(PieceKind::File, t, name.clone())),
    );
    out
}

/// `taskTexts`: the texts of a task that get a vector, the title first.
#[must_use]
pub fn task_texts(task: &Obj) -> Vec<String> {
    task_pieces(task).into_iter().map(|p| p.text).collect()
}

/// `textsKey`: a short hash of the texts (FNV-1a over UTF-16 code units, two lanes, 52 bits as
/// base 36): changes when any of them does. The same key as the web's for the same texts.
#[must_use]
pub fn texts_key<S: AsRef<str>>(texts: &[S]) -> String {
    let mut h1: u32 = 0x811c_9dc5;
    let mut h2: u32 = 0x0100_0193;
    let mut step = |c: u32| {
        h1 = (h1 ^ c).wrapping_mul(16_777_619);
        h2 = (h2 ^ c).wrapping_mul(2_246_822_519);
    };
    for t in texts {
        for c in t.as_ref().encode_utf16() {
            step(u32::from(c));
        }
        step(0x1f);
    }
    base36(u64::from(h1) * 0x10_0000 + u64::from(h2 & 0xf_ffff))
}

/// `n.toString(36)`.
fn base36(mut n: u64) -> String {
    const DIGITS: &[u8; 36] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let mut out = Vec::new();
    loop {
        let d = usize::try_from(n % 36).unwrap_or(0);
        out.push(DIGITS.get(d).copied().unwrap_or(b'0'));
        n /= 36;
        if n == 0 {
            break;
        }
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn obj(v: &Value) -> Obj {
        v.as_object().unwrap().clone()
    }

    #[test]
    fn keys_texts_as_the_web_does() {
        // Worked out by the web's textsKey (chunks.ts), surrogate pairs and all.
        assert_eq!(texts_key::<&str>(&[]), "md4norse4z");
        assert_eq!(texts_key(&["Pay rent"]), "r5dxfn3lmn");
        assert_eq!(texts_key(&["Plan the trip", "Grüße 👋"]), "uayrpajyrv");
        assert_ne!(texts_key(&["a", "b"]), texts_key(&["ab"]));
        assert_ne!(texts_key(&["Pay rent"]), texts_key(&["Pay rant"]));
    }

    #[test]
    fn cuts_text_into_pieces_of_words() {
        let words: Vec<String> = (0..400).map(|i| format!("w{i}")).collect();
        let p = pieces(&words.join("  \n"), 2);
        assert_eq!(p.len(), 2);
        assert_eq!(p[0].split(' ').count(), PIECE_WORDS);
        assert!(p[1].starts_with("w160 "));
        assert!(pieces("   ", 5).is_empty());
    }

    #[test]
    fn reads_title_body_checklist_and_files_in_order() {
        let t = obj(&json!({
            "title": "  Plan the trip ",
            "body": "**Book** the [train](https://x.example)",
            "checklist": [{"text": "Tickets"}, {"text": " "}, {"text": "Hotel"}],
            "attachments": [{"name": "plan.pdf", "text": "Day one: Rome"}],
            "comments": [{"body": "not read", "attachments": [{"name": "a.png"}]}],
        }));
        let p = task_pieces(&t);
        let kinds: Vec<PieceKind> = p.iter().map(|p| p.kind).collect();
        assert_eq!(
            kinds,
            [
                PieceKind::Title,
                PieceKind::Body,
                PieceKind::Checklist,
                PieceKind::File
            ]
        );
        assert_eq!(p[0].text, "Plan the trip");
        assert_eq!(p[1].text, "Book the train");
        assert_eq!(p[2].text, "Tickets; Hotel");
        assert_eq!(p[3].text, "Day one: Rome");
        assert_eq!(p[3].name.as_deref(), Some("plan.pdf"));
        assert!(!task_texts(&t).iter().any(|x| x.contains("not read")));
    }

    #[test]
    fn names_no_file_when_two_were_read() {
        let t = obj(&json!({
            "title": "",
            "attachments": [{"name": "a.pdf", "text": "one"}],
            "comments": [{"attachments": [{"name": "b.pdf", "text": "two"}]}],
        }));
        let p = task_pieces(&t);
        assert_eq!(p.len(), 1);
        assert_eq!(p[0].text, "one two");
        assert_eq!(p[0].name, None);
    }
}
