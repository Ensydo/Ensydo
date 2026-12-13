//! JS string semantics the port needs: UTF-16 lengths, `trim`, `parseInt`, `parseFloat`.

/// A string's length in UTF-16 code units (`length`)
#[must_use]
pub fn u16_len(s: &str) -> usize {
    s.chars().map(char::len_utf16).sum()
}

/// JS's white space and line terminators (`\s`, what `trim` takes off)
#[must_use]
pub fn is_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200A}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202F}'
                | '\u{205F}'
                | '\u{3000}'
                | '\u{FEFF}'
    )
}

/// `trim()`
#[must_use]
pub fn trim(s: &str) -> &str {
    s.trim_matches(is_space)
}

/// `trimStart()`
#[must_use]
pub fn trim_start(s: &str) -> &str {
    s.trim_start_matches(is_space)
}

/// `trimEnd()`
#[must_use]
pub fn trim_end(s: &str) -> &str {
    s.trim_end_matches(is_space)
}

/// Whether there's more than spaces (`/\S/.test(s)`, `s.trim()` truthy)
#[must_use]
pub fn has_text(s: &str) -> bool {
    !trim(s).is_empty()
}

/// `parseInt(s)` (base 10)
#[must_use]
pub fn parse_int(s: &str) -> f64 {
    let s = trim_start(s);
    let (sign, digits) = match s.strip_prefix('-') {
        Some(rest) => (-1.0, rest),
        None => (1.0, s.strip_prefix('+').unwrap_or(s)),
    };
    let end = digits
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(digits.len());
    match digits.get(..end).filter(|d| !d.is_empty()) {
        Some(d) => sign * d.parse::<f64>().unwrap_or(f64::NAN),
        None => f64::NAN,
    }
}

/// `parseFloat(s)`: the longest decimal number at the start
#[must_use]
pub fn parse_float(s: &str) -> f64 {
    let s = trim_start(s);
    let bytes = s.as_bytes();
    let mut i = 0;
    if matches!(bytes.first(), Some(b'+' | b'-')) {
        i += 1;
    }
    if s.get(i..).is_some_and(|r| r.starts_with("Infinity")) {
        return if s.starts_with('-') {
            f64::NEG_INFINITY
        } else {
            f64::INFINITY
        };
    }
    let digits = |i: &mut usize| {
        let from = *i;
        while bytes.get(*i).is_some_and(u8::is_ascii_digit) {
            *i += 1;
        }
        *i > from
    };
    let mut any = digits(&mut i);
    if bytes.get(i) == Some(&b'.') {
        let mut j = i + 1;
        if digits(&mut j) || any {
            any = any || j > i + 1;
            i = j;
        }
    }
    if !any {
        return f64::NAN;
    }
    if matches!(bytes.get(i), Some(b'e' | b'E')) {
        let mut j = i + 1;
        if matches!(bytes.get(j), Some(b'+' | b'-')) {
            j += 1;
        }
        if digits(&mut j) {
            i = j;
        }
    }
    s.get(..i)
        .and_then(|n| n.parse::<f64>().ok())
        .unwrap_or(f64::NAN)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_as_js() {
        assert_eq!(parse_int("08"), 8.0);
        assert_eq!(parse_int(" 12th"), 12.0);
        assert!(parse_int("x").is_nan());
        assert_eq!(parse_float("1.5 days"), 1.5);
        assert_eq!(parse_float("3."), 3.0);
        assert_eq!(parse_float(".5"), 0.5);
        assert!(parse_float("few").is_nan());
        assert_eq!(trim("\u{FEFF} a \n"), "a");
        assert_eq!(u16_len("😀a"), 3);
    }
}
