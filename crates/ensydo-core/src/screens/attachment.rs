//! What an attachment looks like in a card: its kind (`attachment-kind.ts` `kindOf`, `groupOf`),
//! its type badge (`typeLabel`) and its size (`attachments.ts` `formatSize`), so a shell only
//! draws them.

use serde::{Deserialize, Serialize};

/// `attachment-kind.ts` `Kind`: what the file is, for its tile or row and its badge's tint.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    /// A picture the viewer shows.
    Image,
    /// A sketch (`isDrawing`).
    Drawing,
    /// A video.
    Video,
    /// A PDF.
    Pdf,
    /// Audio.
    Audio,
    /// Plain text.
    Text,
    /// A document.
    Doc,
    /// A spreadsheet.
    Sheet,
    /// Slides.
    Slides,
    /// An archive.
    Zip,
    /// Anything else.
    Other,
}

/// `attachment-kind.ts` `Group`: how the card lays it out.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Group {
    /// A tile with its picture (image, drawing, video).
    Media,
    /// A tile with its first page (PDF, text, documents).
    Page,
    /// A player row.
    Audio,
    /// A row with its badge.
    Row,
}

/// What of a file is still to be read for search (`attachment-text.ts` `wantsText`): the shell
/// reads it from the decrypted file and records it (`files` `SetText`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Unread {
    /// The file's own text: a text file's start, a drawing's words, a PDF's text layer (then
    /// OCR for its scanned pages, where the shell has it).
    Text,
    /// Only OCR helps: a picture, or a PDF of which only its own text was read.
    Ocr,
}

/// `formatSize`'s message and number: the shell words it (`size_bytes`, `size_kb`, `size_mb`,
/// `size_gb` with `{n}`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SizeWord {
    /// `bytes`, `kb`, `mb` or `gb`.
    pub unit: String,
    /// The number as the message takes it (`"1.5"`, `"12"`).
    pub n: String,
}

/// The drawings' MIME type (`drawing.ts` `DRAWING_TYPE`).
pub const DRAWING_TYPE: &str = "application/vnd.excalidraw+json";

/// The name's ending (`/\.([a-z0-9]{1,8})$/i`), lower case; empty without one.
fn ext(name: &str) -> String {
    match name.rsplit_once('.') {
        Some((_, e))
            if (1..=8).contains(&e.len()) && e.bytes().all(|b| b.is_ascii_alphanumeric()) =>
        {
            e.to_ascii_lowercase()
        }
        _ => String::new(),
    }
}

/// `isDrawing`.
pub fn is_drawing(name: &str, media_type: &str) -> bool {
    media_type == DRAWING_TYPE || name.to_ascii_lowercase().ends_with(".excalidraw")
}

/// `kindOf`, on the type as stored or typed by the name's ending.
pub fn kind_of(name: &str, media_type: &str) -> Kind {
    let t = if media_type.is_empty() {
        ensydo_kernel::file_types::type_by_name(name)
    } else {
        media_type
    };
    let e = ext(name);
    let e = e.as_str();
    let has = |words: &[&str]| words.iter().any(|w| t.contains(w));
    if is_drawing(name, t) {
        return Kind::Drawing;
    }
    if [
        "image/png",
        "image/jpeg",
        "image/gif",
        "image/webp",
        "image/avif",
        "image/svg+xml",
        "image/bmp",
    ]
    .contains(&t)
    {
        return Kind::Image;
    }
    if t.starts_with("video/") {
        return Kind::Video;
    }
    if t == "application/pdf" || (t.is_empty() && e == "pdf") {
        return Kind::Pdf;
    }
    if t.starts_with("audio/") {
        return Kind::Audio;
    }
    if ["xls", "xlsx", "ods", "csv", "tsv", "numbers"].contains(&e)
        || has(&["spreadsheet", "ms-excel"])
    {
        return Kind::Sheet;
    }
    if ["ppt", "pptx", "odp", "key"].contains(&e) || has(&["presentation", "ms-powerpoint"]) {
        return Kind::Slides;
    }
    if ["doc", "docx", "odt", "rtf", "pages"].contains(&e)
        || has(&["wordprocessing", "msword", "rtf"])
    {
        return Kind::Doc;
    }
    if ["zip", "7z", "rar", "tar", "gz", "tgz", "bz2", "xz"].contains(&e)
        || has(&["zip", "compressed", "x-tar", "x-7z", "x-rar", "gzip"])
    {
        return Kind::Zip;
    }
    if [
        "txt", "md", "markdown", "log", "json", "xml", "yml", "yaml", "ini", "toml",
    ]
    .contains(&e)
        || t.starts_with("text/")
    {
        return Kind::Text;
    }
    Kind::Other
}

/// `wantsText` with OCR: what of the file is still to be read for search, if anything. `read` is
/// the entry's `textV` (none: nothing tried).
pub fn unread(
    id: &str,
    kind: Kind,
    media_type: &str,
    size: Option<u64>,
    read: Option<f64>,
) -> Option<Unread> {
    /// `LIMIT`: the largest file of a kind that's read, in bytes.
    const fn limit(kind: Kind) -> Option<u64> {
        match kind {
            Kind::Pdf | Kind::Image => Some(40_000_000),
            Kind::Text => Some(2_000_000),
            Kind::Drawing => Some(25_000_000),
            _ => None,
        }
    }
    // `isLocal`: a draft's file, on this device only.
    if id.starts_with("local-") || size.unwrap_or(0) > limit(kind)? {
        return None;
    }
    match (kind, read) {
        // `OCR_TYPES`: what's decoded to pixels (an SVG is a drawing).
        (Kind::Image, None) => (media_type != "image/svg+xml").then_some(Unread::Ocr),
        (Kind::Image, Some(_)) => None,
        (_, None) => Some(Unread::Text),
        // Its own text only: a page may be scanned.
        (Kind::Pdf, Some(v)) if v < 2.0 => Some(Unread::Ocr),
        _ => None,
    }
}

/// `groupOf`.
pub fn group_of(kind: Kind) -> Group {
    match kind {
        Kind::Image | Kind::Drawing | Kind::Video => Group::Media,
        Kind::Audio => Group::Audio,
        Kind::Pdf | Kind::Text | Kind::Doc | Kind::Sheet | Kind::Slides => Group::Page,
        Kind::Zip | Kind::Other => Group::Row,
    }
}

/// `typeLabel`: the ending in capitals (up to 4 letters), else the type's subtype, else `FILE`.
pub fn type_label(name: &str, media_type: &str) -> String {
    let e = ext(name);
    if !e.is_empty() && e.len() <= 4 {
        return e.to_ascii_uppercase();
    }
    match media_type.split_once('/') {
        Some((main, sub))
            if !main.is_empty()
                && main.bytes().all(|b| b.is_ascii_alphabetic())
                && (1..=4).contains(&sub.len())
                && sub.bytes().all(|b| b.is_ascii_alphanumeric()) =>
        {
            sub.to_ascii_uppercase()
        }
        _ => "FILE".into(),
    }
}

/// `formatSize`.
#[expect(
    clippy::cast_precision_loss,
    reason = "a file's size is far below 2^52 bytes"
)]
pub fn size_word(bytes: u64) -> SizeWord {
    const K: u64 = 1024;
    if bytes < K {
        return SizeWord {
            unit: "bytes".into(),
            n: bytes.to_string(),
        };
    }
    if bytes < K * K {
        return SizeWord {
            unit: "kb".into(),
            n: js_round(bytes as f64 / K as f64),
        };
    }
    let mb = bytes as f64 / (K * K) as f64;
    if mb < 1024.0 {
        let n = if mb < 10.0 { fixed1(mb) } else { js_round(mb) };
        return SizeWord {
            unit: "mb".into(),
            n,
        };
    }
    SizeWord {
        unit: "gb".into(),
        n: fixed1(mb / 1024.0),
    }
}

/// `toFixed(1)` of a positive number: a tie rounds up, as JS does (`{:.1}` rounds it to even).
fn fixed1(x: f64) -> String {
    let tenths = (x * 10.0 + 0.5).floor();
    format!("{:.1}", tenths / 10.0)
}

/// `Math.round` of a positive number, as its digits.
fn js_round(x: f64) -> String {
    format!("{}", (x + 0.5).floor())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kinds_follow_attachment_kind_ts() {
        assert_eq!(kind_of("a.png", "image/png"), Kind::Image);
        assert_eq!(kind_of("a.heic", "image/heic"), Kind::Other);
        assert_eq!(kind_of("Sketch.excalidraw", ""), Kind::Drawing);
        assert_eq!(kind_of("a", DRAWING_TYPE), Kind::Drawing);
        assert_eq!(kind_of("clip.mp4", "video/mp4"), Kind::Video);
        assert_eq!(kind_of("a.pdf", ""), Kind::Pdf);
        assert_eq!(kind_of("a.pdf", "application/octet-stream"), Kind::Other);
        assert_eq!(kind_of("a.mp3", "audio/mpeg"), Kind::Audio);
        assert_eq!(kind_of("Budget.XLSX", ""), Kind::Sheet);
        assert_eq!(kind_of("a", "application/vnd.ms-excel"), Kind::Sheet);
        assert_eq!(kind_of("a.key", ""), Kind::Slides);
        assert_eq!(kind_of("a.docx", ""), Kind::Doc);
        assert_eq!(kind_of("a.tgz", ""), Kind::Zip);
        assert_eq!(kind_of("notes.md", ""), Kind::Text);
        assert_eq!(kind_of("a", "text/plain"), Kind::Text);
        assert_eq!(group_of(Kind::Video), Group::Media);
        assert_eq!(group_of(Kind::Sheet), Group::Page);
        assert_eq!(group_of(Kind::Audio), Group::Audio);
        assert_eq!(group_of(Kind::Zip), Group::Row);
    }

    #[test]
    fn unread_follows_wants_text() {
        let u = |kind, ty, size, read| unread("a", kind, ty, Some(size), read);
        assert_eq!(u(Kind::Text, "", 2_000_000, None), Some(Unread::Text));
        assert_eq!(u(Kind::Text, "", 2_000_001, None), None);
        assert_eq!(u(Kind::Text, "", 5, Some(1.0)), None);
        assert_eq!(u(Kind::Drawing, "", 5, None), Some(Unread::Text));
        assert_eq!(u(Kind::Pdf, "", 5, None), Some(Unread::Text));
        assert_eq!(u(Kind::Pdf, "", 5, Some(1.0)), Some(Unread::Ocr));
        assert_eq!(u(Kind::Pdf, "", 5, Some(2.0)), None);
        assert_eq!(u(Kind::Image, "image/png", 5, None), Some(Unread::Ocr));
        assert_eq!(u(Kind::Image, "image/png", 40_000_001, None), None);
        assert_eq!(u(Kind::Image, "image/png", 5, Some(1.0)), None);
        assert_eq!(u(Kind::Image, "image/svg+xml", 5, None), None);
        assert_eq!(u(Kind::Doc, "", 5, None), None);
        assert_eq!(unread("local-1", Kind::Text, "", Some(5), None), None);
        assert_eq!(unread("a", Kind::Text, "", None, None), Some(Unread::Text));
    }

    #[test]
    fn labels_follow_type_label() {
        assert_eq!(type_label("Report.pdf", "application/pdf"), "PDF");
        assert_eq!(type_label("photo.jpeg", "image/jpeg"), "JPEG");
        assert_eq!(type_label("a.markdown", "text/markdown"), "FILE");
        assert_eq!(type_label("a.excalidraw", "image/png"), "PNG");
        assert_eq!(type_label("noext", ""), "FILE");
    }

    #[test]
    fn sizes_follow_format_size() {
        let w = |b| {
            let s = size_word(b);
            format!("{} {}", s.n, s.unit)
        };
        assert_eq!(w(0), "0 bytes");
        assert_eq!(w(1023), "1023 bytes");
        assert_eq!(w(1536), "2 kb");
        assert_eq!(w(1024 * 1024 + 1024 * 512), "1.5 mb");
        assert_eq!(w(25 * 1024 * 1024 + 600 * 1024), "26 mb");
        assert_eq!(w(3 * 1024 * 1024 * 1024 / 2), "1.5 gb");
        // Ties round up, as `toFixed(1)` does: 1.25 MB, 2.25 GB.
        assert_eq!(w(1_310_720), "1.3 mb");
        assert_eq!(w(9 * 1024 * 1024 * 1024 / 4), "2.3 gb");
    }
}
