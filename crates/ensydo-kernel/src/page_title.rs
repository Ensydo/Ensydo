//! `page-title.ts`: a web page's title from its HTML (u16iJLeB), as the server's pass-through and
//! the Android app read it. Tests: `packages/core/src/page-title.test.ts` (on the shim).

use crate::quickadd::jsre::re;

/// `MAX_TITLE_LENGTH`: longer titles are cut (in UTF-16 units, as JS counts).
pub const MAX_TITLE_LENGTH: usize = 300;

/// The common named character references.
const NAMED: [(&str, &str); 20] = [
    ("amp", "&"),
    ("lt", "<"),
    ("gt", ">"),
    ("quot", "\""),
    ("apos", "'"),
    ("nbsp", "\u{a0}"),
    ("ndash", "–"),
    ("mdash", "—"),
    ("hellip", "…"),
    ("laquo", "«"),
    ("raquo", "»"),
    ("lsquo", "‘"),
    ("rsquo", "’"),
    ("ldquo", "“"),
    ("rdquo", "”"),
    ("middot", "·"),
    ("bull", "•"),
    ("copy", "©"),
    ("reg", "®"),
    ("trade", "™"),
];

/// Digits in `radix` as a number, saturating (they are all digits of it).
fn code_of(digits: &str, radix: u32) -> u64 {
    digits.chars().fold(0u64, |n, c| {
        n.saturating_mul(u64::from(radix))
            .saturating_add(u64::from(c.to_digit(radix).unwrap_or(0)))
    })
}

/// `decodeEntities`: HTML character references in a title (numeric, and the common named ones).
#[must_use]
pub fn decode_entities(text: &str) -> String {
    re!(r"&(#x[0-9a-f]+|#\d+|[a-z]+);", "i").replace_all(text, |m| {
        let whole = m.text(text);
        let reference = m.get(text, 1).unwrap_or("");
        if let Some(number) = reference.strip_prefix('#') {
            let code = match number.strip_prefix(['x', 'X']) {
                Some(hex) => code_of(hex, 16),
                None => code_of(number, 10),
            };
            // (Surrogates and 0 aren't characters; `char::from_u32` refuses them too.)
            return u32::try_from(code)
                .ok()
                .filter(|c| *c > 0)
                .and_then(char::from_u32)
                .map_or_else(|| whole.to_owned(), String::from);
        }
        let lower = reference.to_ascii_lowercase();
        NAMED
            .iter()
            .find(|(name, _)| *name == lower)
            .map_or_else(|| whole.to_owned(), |(_, ch)| (*ch).to_owned())
    })
}

/// The `content` of the first `<meta>` whose `property` or `name` is `og:title` or
/// `twitter:title` (`twitter`), as `metaContent`.
fn meta_content(html: &str, twitter: bool) -> Option<String> {
    let named = if twitter {
        re!(r#"(?:property|name)\s*=\s*["']?twitter:title["'\s/>]"#, "i")
    } else {
        re!(r#"(?:property|name)\s*=\s*["']?og:title["'\s/>]"#, "i")
    };
    for m in re!(r"<meta(?:[^A-Za-z0-9_>][^>]*)?>", "i").match_all(html) {
        let tag = m.text(html);
        if !named.test(tag) {
            continue;
        }
        if let Some(content) = re!(r#"content\s*=\s*(?:"([^"]*)"|'([^']*)')"#, "i").exec(tag) {
            return content
                .get(tag, 1)
                .or_else(|| content.get(tag, 2))
                .map(str::to_owned);
        }
    }
    None
}

/// The first `n` UTF-16 units of `s` (without a half of a pair cut in two: JS keeps that half,
/// a lone surrogate, which a Rust string can't hold).
fn utf16_prefix(s: &str, n: usize) -> &str {
    let mut units = 0;
    for (i, c) in s.char_indices() {
        units += c.len_utf16();
        if units > n {
            return s.get(..i).unwrap_or(s);
        }
    }
    s
}

// The TS's `\b` after a tag's name is spelled out (a character that isn't a word's, or none),
// so the patterns need no lookaround and run in linear time on pages of any size.

/// `pageTitle`: a page's title from its HTML, `<title>`, else `og:title`/`twitter:title`; `None`
/// if none.
#[must_use]
pub fn page_title(html: &str) -> Option<String> {
    // Not one inside an inline SVG (its <title> is an image's caption).
    let outside =
        re!(r"<svg(?:[^A-Za-z0-9_][\s\S]*?)?<\/svg\s*>", "i").replace_all(html, |_| String::new());
    let title_tag = re!(
        r"<title(?:[^A-Za-z0-9_>][^>]*)?>([\s\S]*?)<\/title\s*>",
        "i"
    )
    .exec(&outside)
    .and_then(|m| m.get(&outside, 1).map(str::to_owned));
    let candidates = [
        title_tag,
        meta_content(&outside, false),
        meta_content(&outside, true),
    ];
    for raw in candidates.into_iter().flatten() {
        let bare = re!(r"<[^>]*>").replace_all(&raw, |_| String::new());
        let spaced = re!(r"\s+").replace_all(&decode_entities(&bare), |_| " ".to_owned());
        // (Every run of spaces is one ' ' now, so that's all `trim` has left to take.)
        let title = spaced.trim_matches(' ');
        if title.is_empty() {
            continue;
        }
        let length: usize = title.chars().map(char::len_utf16).sum();
        return Some(if length > MAX_TITLE_LENGTH {
            format!("{}…", utf16_prefix(title, MAX_TITLE_LENGTH - 1))
        } else {
            title.to_owned()
        });
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_titles() {
        assert_eq!(
            page_title(
                "<html><head><TITLE lang=en>\n Tom &amp; Jerry &#8211; &#x1F600; &bogus; </title>"
            )
            .as_deref(),
            Some("Tom & Jerry – 😀 &bogus;")
        );
        assert_eq!(
            page_title(r#"<svg><title>Icon</title></svg><meta content='Og' property="og:title">"#)
                .as_deref(),
            Some("Og")
        );
        assert_eq!(
            page_title(r#"<meta name=twitter:title content="Tw">"#).as_deref(),
            Some("Tw")
        );
        assert_eq!(page_title("<title> <b></b> </title>"), None);
        // Out of range, surrogates and 0 stay as written.
        assert_eq!(
            decode_entities("&#0;&#xD800;&#1114112;&#99999999999999999999999;"),
            "&#0;&#xD800;&#1114112;&#99999999999999999999999;"
        );
        // \s is JS's: U+FEFF is a space, U+0085 isn't.
        assert_eq!(
            page_title("<title>\u{feff}a\u{85}b\u{3000}c</title>").as_deref(),
            Some("a\u{85}b c")
        );
    }

    #[test]
    fn reads_large_pages() {
        let html = format!(
            "{}<svg><title>x</title></svg><title>Hi</title>",
            "x".repeat(2_000_000)
        );
        assert_eq!(page_title(&html).as_deref(), Some("Hi"));
        assert_eq!(
            page_title("<titlex>No</titlex><title>Yes</title>").as_deref(),
            Some("Yes")
        );
        assert_eq!(
            page_title("<svg_x><title>Kept</title>").as_deref(),
            Some("Kept")
        );
    }

    #[test]
    fn cuts_long_titles_in_utf16_units() {
        let long = "😀".repeat(200);
        let title = page_title(&format!("<title>{long}</title>")).unwrap_or_default();
        // 149 whole pairs (298 units) and the ellipsis; JS would keep half of the 150th too.
        assert_eq!(title, format!("{}…", "😀".repeat(149)));
        let plain = "a".repeat(400);
        let title = page_title(&format!("<title>{plain}</title>")).unwrap_or_default();
        assert_eq!(title.chars().count(), MAX_TITLE_LENGTH);
    }
}
