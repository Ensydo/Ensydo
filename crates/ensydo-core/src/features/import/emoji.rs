//! `import.ts` `splitEmoji` and `keyOf`: a name that starts with an emoji ("🛒 Groceries") gives
//! the list its icon and keeps the rest as its name (QVvdQAO8), and names are matched without it,
//! in any case.
//!
//! The web reads the first grapheme with `Intl.Segmenter` and tests it against
//! `\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F|\p{Regional_Indicator}|\u20E3`. The
//! core's regex carries no emoji tables, so the grapheme and its properties are worked out here:
//! an emoji's cluster (its modifiers, variation selector, keycap, tags and ZWJ sequence), and the
//! code points Unicode 15 draws as emoji by default.

/// A code point drawn as an emoji by default (`Emoji_Presentation`): everything from the
/// pictographs' planes on (U+1F000 and up, but the few text-style letters among them), and the
/// older symbols listed.
fn presentation(c: char) -> bool {
    let u = u32::from(c);
    if (0x1_F000..=0x1_FAFF).contains(&u) {
        // Enclosed letters and the like that are text by default (🅰 🅱 🅾 🅿 🈂 🈷 and the rest).
        return !matches!(u, 0x1_F000..=0x1_F003 | 0x1_F005..=0x1_F0CE | 0x1_F0D0..=0x1_F18D)
            && !matches!(
                u,
                0x1_F18F..=0x1_F190 | 0x1_F19B..=0x1_F1E5 | 0x1_F202 | 0x1_F237
            );
    }
    matches!(
        u,
        0x231A..=0x231B
            | 0x23E9..=0x23EC
            | 0x23F0
            | 0x23F3
            | 0x25FD..=0x25FE
            | 0x2614..=0x2615
            | 0x2648..=0x2653
            | 0x267F
            | 0x2693
            | 0x26A1
            | 0x26AA..=0x26AB
            | 0x26BD..=0x26BE
            | 0x26C4..=0x26C5
            | 0x26CE
            | 0x26D4
            | 0x26EA
            | 0x26F2..=0x26F3
            | 0x26F5
            | 0x26FA
            | 0x26FD
            | 0x2705
            | 0x270A..=0x270B
            | 0x2728
            | 0x274C
            | 0x274E
            | 0x2753..=0x2755
            | 0x2757
            | 0x2795..=0x2797
            | 0x27B0
            | 0x27BF
            | 0x2B1B..=0x2B1C
            | 0x2B50
            | 0x2B55
    )
}

/// A code point that is an emoji when a variation selector asks for it
/// (`Extended_Pictographic`), on the Basic Multilingual Plane; the planes above are all
/// pictographic where [`presentation`] doesn't already count them.
fn pictographic(c: char) -> bool {
    let u = u32::from(c);
    matches!(
        u,
        0xA9 | 0xAE
            | 0x203C
            | 0x2049
            | 0x2122
            | 0x2139
            | 0x2194..=0x2199
            | 0x21A9..=0x21AA
            | 0x231A..=0x231B
            | 0x2328
            | 0x2388
            | 0x23CF
            | 0x23E9..=0x23F3
            | 0x23F8..=0x23FA
            | 0x24C2
            | 0x25AA..=0x25AB
            | 0x25B6
            | 0x25C0
            | 0x25FB..=0x25FE
            | 0x2600..=0x27BF
            | 0x2934..=0x2935
            | 0x2B05..=0x2B07
            | 0x2B1B..=0x2B1C
            | 0x2B50
            | 0x2B55
            | 0x3030
            | 0x303D
            | 0x3297
            | 0x3299
            | 0x1_F000..=0x1_FAFF
    )
}

/// A regional indicator (half of a flag).
fn regional(c: char) -> bool {
    ('\u{1F1E6}'..='\u{1F1FF}').contains(&c)
}

/// What extends a grapheme after its first code point: marks the segmenter keeps with it
/// (variation selectors, the keycap, skin tones, tags, combining marks).
fn extends(c: char) -> bool {
    matches!(
        u32::from(c),
        0xFE00..=0xFE0F
            | 0x20E3
            | 0x1_F3FB..=0x1_F3FF
            | 0xE_0020..=0xE_007F
            | 0x0300..=0x036F
            | 0x20D0..=0x20FF
    )
}

/// The first grapheme of `s` as the segmenter has it for an emoji: the first code point with
/// what extends it, a second regional indicator after a first (a flag), and what a zero-width
/// joiner adds.
fn first_grapheme(s: &str) -> &str {
    let mut it = s.char_indices().peekable();
    let Some((_, first)) = it.next() else {
        return "";
    };
    let mut end = first.len_utf8();
    if regional(first)
        && let Some(&(i, c)) = it.peek()
        && regional(c)
    {
        end = i + c.len_utf8();
        it.next();
    }
    while let Some(&(i, c)) = it.peek() {
        if extends(c) {
            end = i + c.len_utf8();
            it.next();
        } else if c == '\u{200D}' && pictographic(first) {
            it.next();
            end = i + c.len_utf8();
            if let Some(&(j, d)) = it.peek()
                && pictographic(d)
            {
                end = j + d.len_utf8();
                it.next();
            }
        } else {
            break;
        }
    }
    s.get(..end).unwrap_or(s)
}

/// The `EMOJI` test of a grapheme.
fn is_emoji(g: &str) -> bool {
    let mut chars = g.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    presentation(first)
        || regional(first)
        || g.contains('\u{20E3}')
        || g.chars()
            .zip(g.chars().skip(1))
            .any(|(a, b)| b == '\u{FE0F}' && pictographic(a))
}

/// `splitEmoji`: the name (trimmed) and its leading emoji as an icon (`emoji:🛒`); a name that is
/// only an emoji stays a name without an icon (it would show twice).
#[must_use]
pub fn split_emoji(name: &str) -> (String, Option<String>) {
    let trimmed = name.trim();
    let first = first_grapheme(trimmed);
    let icon = format!("emoji:{first}");
    if first.is_empty() || !is_emoji(first) || icon.encode_utf16().count() > 64 {
        return (trimmed.to_owned(), None);
    }
    let rest = trimmed.get(first.len()..).unwrap_or("").trim();
    if rest.is_empty() {
        (trimmed.to_owned(), None)
    } else {
        (rest.to_owned(), Some(icon))
    }
}

/// `keyOf`: how list names are matched, without a leading emoji, in any case.
#[must_use]
pub fn key_of(name: &str) -> String {
    split_emoji(name).0.to_lowercase()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn split(s: &str) -> (String, Option<String>) {
        split_emoji(s)
    }

    #[test]
    fn a_leading_emoji_becomes_the_icon() {
        assert_eq!(
            split("🛒 Groceries"),
            ("Groceries".into(), Some("emoji:🛒".into()))
        );
        assert_eq!(split("  ✅Done "), ("Done".into(), Some("emoji:✅".into())));
        assert_eq!(split("👩‍💻 Work"), ("Work".into(), Some("emoji:👩‍💻".into())));
        assert_eq!(split("🇩🇪 Trip"), ("Trip".into(), Some("emoji:🇩🇪".into())));
        assert_eq!(split("👍🏽 Good"), ("Good".into(), Some("emoji:👍🏽".into())));
        assert_eq!(
            split("❤\u{FE0F} Love"),
            ("Love".into(), Some("emoji:❤\u{FE0F}".into()))
        );
        assert_eq!(
            split("1\u{FE0F}\u{20E3} First"),
            ("First".into(), Some("emoji:1\u{FE0F}\u{20E3}".into()))
        );
    }

    #[test]
    fn text_symbols_and_a_lone_emoji_stay_names() {
        assert_eq!(split("© Legal"), ("© Legal".into(), None));
        assert_eq!(split("™ Brand"), ("™ Brand".into(), None));
        assert_eq!(split("2024 taxes"), ("2024 taxes".into(), None));
        assert_eq!(split("🛒"), ("🛒".into(), None));
        assert_eq!(split("Groceries 🛒"), ("Groceries 🛒".into(), None));
        assert_eq!(split(""), (String::new(), None));
    }

    #[test]
    fn names_match_without_the_emoji_in_any_case() {
        assert_eq!(key_of("🛒 Groceries"), "groceries");
        assert_eq!(key_of("GROCERIES"), "groceries");
    }
}
