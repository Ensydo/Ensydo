//! The bits of JavaScript's string and number handling the TS config code leans on
//! (`String.prototype.trim`, `Number(...)`, `Number.isInteger`, `decodeURIComponent`).

/// Whether JS's `trim` and `\s` treat `c` as white space (`WhiteSpace` and `LineTerminator`).
pub(crate) fn is_ws(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
    )
}

/// `s.trim()`.
pub(crate) fn trim(s: &str) -> &str {
    s.trim_matches(is_ws)
}

/// `Number(s)`: `""` and white space are 0, `0x`/`0o`/`0b` literals and `Infinity` count, anything
/// else that isn't a decimal literal is NaN.
pub(crate) fn number(s: &str) -> f64 {
    let t = trim(s);
    if t.is_empty() {
        return 0.0;
    }
    for (prefix, radix) in [
        ("0x", 16),
        ("0X", 16),
        ("0o", 8),
        ("0O", 8),
        ("0b", 2),
        ("0B", 2),
    ] {
        if let Some(digits) = t.strip_prefix(prefix) {
            return radix_number(digits, radix);
        }
    }
    decimal(t)
}

fn radix_number(digits: &str, radix: u32) -> f64 {
    if digits.is_empty() {
        return f64::NAN;
    }
    let mut acc = 0.0;
    for c in digits.chars() {
        match c.to_digit(radix) {
            Some(v) => acc = acc * f64::from(radix) + f64::from(v),
            None => return f64::NAN,
        }
    }
    acc
}

fn decimal(t: &str) -> f64 {
    let (negative, body) = match t.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, t.strip_prefix('+').unwrap_or(t)),
    };
    if body == "Infinity" {
        return if negative {
            f64::NEG_INFINITY
        } else {
            f64::INFINITY
        };
    }
    if !is_decimal_literal(body) {
        return f64::NAN;
    }
    match body.parse::<f64>() {
        Ok(v) if negative => -v,
        Ok(v) => v,
        Err(_) => f64::NAN,
    }
}

/// `digits [. digits] [e [+-] digits]` with at least one digit in the mantissa.
fn is_decimal_literal(body: &str) -> bool {
    let digits = |s: &str| s.chars().all(|c| c.is_ascii_digit());
    let (mantissa, exponent) = match body.split_once(['e', 'E']) {
        Some((m, e)) => (m, Some(e)),
        None => (body, None),
    };
    let (int, frac) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    if !digits(int) || !digits(frac) || int.len() + frac.len() == 0 {
        return false;
    }
    match exponent {
        None => true,
        Some(e) => {
            let e = e.strip_prefix(['+', '-']).unwrap_or(e);
            !e.is_empty() && digits(e)
        }
    }
}

/// `Number.isInteger(n)`.
pub(crate) fn is_integer(n: f64) -> bool {
    n.is_finite() && n.trunc().to_bits() == n.to_bits()
}

/// A non-negative JS number as an integer, saturating (callers have checked it's an integer).
pub(crate) fn to_u64(n: f64) -> u64 {
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "a saturating cast of a value the caller has checked"
    )]
    let v = n as u64;
    v
}

/// A JS number known to be a whole number in 0..=65535.
pub(crate) fn to_u16(n: f64) -> u16 {
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "a saturating cast of a value the caller has range-checked"
    )]
    let v = n as u16;
    v
}

/// `decodeURIComponent(s)`; `None` where JS throws `URIError`.
pub(crate) fn decode_uri_component(s: &str) -> Option<String> {
    fn hex(b: u8) -> Option<u8> {
        u8::try_from(char::from(b).to_digit(16)?).ok()
    }
    let mut bytes = Vec::with_capacity(s.len());
    let mut it = s.bytes();
    while let Some(b) = it.next() {
        if b == b'%' {
            let high = hex(it.next()?)?;
            let low = hex(it.next()?)?;
            bytes.push((high << 4) | low);
        } else {
            bytes.push(b);
        }
    }
    String::from_utf8(bytes).ok()
}
