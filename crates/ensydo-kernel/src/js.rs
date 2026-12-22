//! JS semantics the kernel's output depends on (the roadmap's `jscompat`): string order by
//! UTF-16 code units, `Number.prototype.toString`, `JSON.stringify` and `canonical.ts`
//! `canonicalJson`. Fixtures: `fixtures/merge.fixture.json` (`canonical` cases).
//!
//! Values are `serde_json::Value` with `preserve_order`, so an object's keys stay in the order
//! they were set, as in JS. JS also puts array-index keys (`"9"`, `"2024"`) first in any object,
//! in numeric order: [`js_order`] does that to an object the kernel builds.

use std::cmp::Ordering;

use serde_json::{Map, Value};

/// JS `a < b` on strings: by UTF-16 code units, which differs from Rust's byte (code point)
/// order once one side has a character above U+FFFF and the other one in U+E000–U+FFFF.
#[must_use]
pub fn cmp_utf16(a: &str, b: &str) -> Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

/// The order a sort puts two text fields in (`order.ts` `cmpText`): strings by UTF-16 code units,
/// before anything that isn't one (missing, `null`, a number), which all tie. JS's `<` gives 0
/// for a string against `undefined`, which isn't an order: `sort_by` may panic on it (MrTKMV6A).
#[must_use]
pub fn cmp_text(a: Option<&str>, b: Option<&str>) -> Ordering {
    match (a, b) {
        (Some(a), Some(b)) => cmp_utf16(a, b),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => Ordering::Equal,
    }
}

/// The order a sort puts two numbers in, total as `sort_by` needs: by value (`-0` as `0`), NaN
/// after every number. Where neither is NaN, the sign of JS's `a - b`.
#[must_use]
pub fn cmp_num(a: f64, b: f64) -> Ordering {
    a.partial_cmp(&b)
        .unwrap_or_else(|| a.is_nan().cmp(&b.is_nan()))
}

/// JS `String(n)` (`Number::toString(10)`, ECMA-262 6.1.6.1.20): the shortest digits that read
/// back as `n` (ties to even, as the spec says, through `ryu-js`), plain from 1e-6 up to 1e21.
#[must_use]
pub fn number_to_string(n: f64) -> String {
    ryu_js::Buffer::new().format(n).to_owned()
}

/// JS `Number(s)` of a string (`StringToNumber`, ECMA-262 7.1.4.1.1): trimmed of white space,
/// empty is 0, `0x`/`0o`/`0b` integers, `Infinity` with a sign, else a decimal literal; NaN for
/// anything else (where Rust's parser is more lenient: `inf`, `nan`, `1_0`).
#[must_use]
pub fn number(s: &str) -> f64 {
    let t = s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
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
            if digits.is_empty() || !digits.chars().all(|c| c.is_digit(radix)) {
                return f64::NAN;
            }
            return digits
                .chars()
                .filter_map(|c| c.to_digit(radix))
                .fold(0.0, |n, d| n * f64::from(radix) + f64::from(d));
        }
    }
    let (sign, unsigned) = match t.as_bytes().first() {
        Some(b'-') => (-1.0, t.get(1..).unwrap_or_default()),
        Some(b'+') => (1.0, t.get(1..).unwrap_or_default()),
        _ => (1.0, t),
    };
    if unsigned == "Infinity" {
        return sign * f64::INFINITY;
    }
    // A StrDecimalLiteral: digits, at most one dot with digits on a side, an optional exponent.
    let bytes = unsigned.as_bytes();
    let mut i = 0;
    let digits = |i: &mut usize| {
        let start = *i;
        while bytes.get(*i).is_some_and(u8::is_ascii_digit) {
            *i += 1;
        }
        *i - start
    };
    let mut mantissa = digits(&mut i);
    if bytes.get(i) == Some(&b'.') {
        i += 1;
        mantissa += digits(&mut i);
    }
    if mantissa == 0 {
        return f64::NAN;
    }
    if matches!(bytes.get(i), Some(b'e' | b'E')) {
        i += 1;
        if matches!(bytes.get(i), Some(b'+' | b'-')) {
            i += 1;
        }
        if digits(&mut i) == 0 {
            return f64::NAN;
        }
    }
    if i != bytes.len() {
        return f64::NAN;
    }
    unsigned.parse::<f64>().map_or(f64::NAN, |n| sign * n)
}

/// JSON.stringify's quoting of a string (`QuoteJSONString`): `"`, `\` and control characters
/// escaped, `\b \f \n \r \t` by name, the rest as `\u00xx` in lower case.
fn quote(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if u32::from(c) < 0x20 => out.push_str(&format!("\\u{:04x}", u32::from(c))),
            c => out.push(c),
        }
    }
    out.push('"');
}

fn write(value: &Value, out: &mut String) {
    match value {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => match n.as_f64() {
            Some(f) if f.is_finite() => out.push_str(&number_to_string(f)),
            _ => out.push_str("null"),
        },
        Value::String(s) => quote(s, out),
        Value::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write(item, out);
            }
            out.push(']');
        }
        Value::Object(map) => write_fields(map, out),
    }
}

fn write_fields<'a>(
    fields: impl IntoIterator<Item = (impl AsRef<str>, &'a Value)>,
    out: &mut String,
) {
    out.push('{');
    for (i, (k, v)) in fields.into_iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        quote(k.as_ref(), out);
        out.push(':');
        write(v, out);
    }
    out.push('}');
}

/// `JSON.stringify(value)`, byte for byte, keys in the order they're in.
#[must_use]
pub fn stringify(value: &Value) -> String {
    let mut out = String::new();
    write(value, &mut out);
    out
}

/// [`stringify`] of an object of these fields (as `Value::Object` of them, which would take a
/// copy).
#[must_use]
pub fn stringify_fields<'a>(
    fields: impl IntoIterator<Item = (impl AsRef<str>, &'a Value)>,
) -> String {
    let mut out = String::new();
    write_fields(fields, &mut out);
    out
}

/// `JSON.stringify(value, null, indent)`, byte for byte: each item and key on a line of its own,
/// `indent` deeper per level, `": "` after a key; empty arrays and objects stay `[]` and `{}`.
#[must_use]
pub fn stringify_indented(value: &Value, indent: &str) -> String {
    let mut out = String::new();
    write_indented(value, indent, "", &mut out);
    out
}

fn write_indented(value: &Value, indent: &str, at: &str, out: &mut String) {
    let inner = format!("{at}{indent}");
    match value {
        Value::Array(items) if !items.is_empty() => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                out.push_str(if i > 0 { ",\n" } else { "\n" });
                out.push_str(&inner);
                write_indented(item, indent, &inner, out);
            }
            out.push('\n');
            out.push_str(at);
            out.push(']');
        }
        Value::Object(map) if !map.is_empty() => {
            out.push('{');
            for (i, (k, v)) in map.iter().enumerate() {
                out.push_str(if i > 0 { ",\n" } else { "\n" });
                out.push_str(&inner);
                quote(k, out);
                out.push_str(": ");
                write_indented(v, indent, &inner, out);
            }
            out.push('\n');
            out.push_str(at);
            out.push('}');
        }
        other => write(other, out),
    }
}

/// Whether JS treats a key as an array index (ECMA-262 `CanonicalNumericIndexString` below
/// 2^32 - 1), which puts it before every other key of an object.
fn array_index(key: &str) -> Option<u32> {
    let canonical =
        key == "0" || (!key.starts_with('0') && key.bytes().all(|b| b.is_ascii_digit()));
    if !canonical || key.is_empty() {
        return None;
    }
    key.parse::<u32>().ok().filter(|n| *n < u32::MAX)
}

/// An object's keys in the order JS keeps them: array indices first, ascending, then the others
/// in the order they were set.
pub fn js_order(map: &mut Map<String, Value>) {
    if !map.keys().any(|k| array_index(k).is_some()) {
        return;
    }
    let mut indices: Vec<(u32, String, Value)> = Vec::new();
    let mut rest = Map::new();
    for (k, v) in std::mem::take(map) {
        match array_index(&k) {
            Some(n) => indices.push((n, k, v)),
            None => {
                rest.insert(k, v);
            }
        }
    }
    indices.sort_by_key(|(n, _, _)| *n);
    for (_, k, v) in indices {
        map.insert(k, v);
    }
    map.extend(rest);
}

/// The value with every object's keys sorted by UTF-16 code units (`canonicalJson`'s replacer),
/// which `Object.fromEntries` then puts in JS order ([`js_order`]).
#[must_use]
pub fn sorted(value: &Value) -> Value {
    match value {
        Value::Array(items) => Value::Array(items.iter().map(sorted).collect()),
        Value::Object(map) => {
            let mut entries: Vec<(&String, &Value)> = map.iter().collect();
            entries.sort_by(|(a, _), (b, _)| cmp_utf16(a, b));
            let mut out = Map::new();
            for (k, v) in entries {
                out.insert(k.clone(), sorted(v));
            }
            js_order(&mut out);
            Value::Object(out)
        }
        other => other.clone(),
    }
}

/// `canonical.ts` `canonicalJson`: JSON with object keys sorted.
#[must_use]
pub fn canonical_json(value: &Value) -> String {
    stringify(&sorted(value))
}

/// `canonicalJson(a) >= canonicalJson(b)`, compared as JS compares strings.
#[must_use]
pub fn canonical_ge(a: &Value, b: &Value) -> bool {
    cmp_utf16(&canonical_json(a), &canonical_json(b)) != Ordering::Less
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_numbers_as_js() {
        for (n, s) in [
            (0.0, "0"),
            (-0.0, "0"),
            (1.0, "1"),
            (-1.5, "-1.5"),
            (0.1 + 0.2, "0.30000000000000004"),
            (1e21, "1e+21"),
            (1e20, "100000000000000000000"),
            (123_456_789_012_345_680_000.0, "123456789012345680000"),
            (1e-6, "0.000001"),
            (1e-7, "1e-7"),
            (2f64.powi(50) + 0.25, "1125899906842624.2"),
            (2f64.powi(47) + 0.125, "140737488355328.12"),
            (f64::NAN, "NaN"),
            (f64::NEG_INFINITY, "-Infinity"),
            (1.5e-7, "1.5e-7"),
            (2.5e25, "2.5e+25"),
            (9_007_199_254_740_992.0, "9007199254740992"),
            (5e-324, "5e-324"),
            (f64::MAX, "1.7976931348623157e+308"),
            (1_700_000_000_000.0, "1700000000000"),
        ] {
            assert_eq!(number_to_string(n), s, "{n:e}");
        }
    }

    #[test]
    fn orders_keys_as_js() {
        let v: Value =
            serde_json::from_str(r#"{"10":1,"9":2,"a":3,"!":4,"01":5,"4294967295":6}"#).unwrap();
        assert_eq!(
            canonical_json(&v),
            r#"{"9":2,"10":1,"!":4,"01":5,"4294967295":6,"a":3}"#
        );
    }

    #[test]
    fn orders_strings_by_utf16_code_units() {
        assert_eq!(cmp_utf16("\u{ffff}", "\u{10000}"), Ordering::Greater);
        assert_eq!("\u{ffff}".cmp("\u{10000}"), Ordering::Less);
        assert_eq!(cmp_utf16("a", "b"), Ordering::Less);
    }

    #[test]
    fn stringifies_and_sorts_as_js() {
        let v: Value =
            serde_json::from_str(r#"{"b":1.0,"a":[1e21,"\u0001\n "],"😀":null,"￿":true}"#).unwrap();
        assert_eq!(
            stringify(&v),
            "{\"b\":1,\"a\":[1e+21,\"\\u0001\\n\u{2028}\"],\"\u{1f600}\":null,\"\u{ffff}\":true}"
        );
        assert_eq!(
            canonical_json(&v),
            "{\"a\":[1e+21,\"\\u0001\\n\u{2028}\"],\"b\":1,\"\u{1f600}\":null,\"\u{ffff}\":true}"
        );
    }
}

#[cfg(test)]
mod number_tests {
    use super::number;

    #[test]
    fn reads_strings_as_js_number_does() {
        let cases: [(&str, f64); 12] = [
            ("", 0.0),
            ("  4 ", 4.0),
            ("0x1f", 31.0),
            ("-Infinity", f64::NEG_INFINITY),
            ("1e3", 1000.0),
            (".5", 0.5),
            ("5.", 5.0),
            ("-0.25", -0.25),
            ("+7", 7.0),
            ("\u{feff}2", 2.0),
            ("0b101", 5.0),
            ("0o17", 15.0),
        ];
        for (s, n) in cases {
            assert_eq!(number(s).to_bits(), n.to_bits(), "{s:?}");
        }
        for s in [
            "inf",
            "nan",
            "1_0",
            "abc",
            "1e",
            ".",
            "-0x1",
            "0x",
            "Infinityx",
        ] {
            assert!(number(s).is_nan(), "{s:?}");
        }
    }
}

/// JS truthiness of a JSON value (`None`: `undefined`): `false`, `0`, `NaN`, `""` and `null` are
/// falsy, every object and array truthy.
#[must_use]
pub fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// JS `Number(x)` of a JSON value (`None`: `undefined`, NaN), as `<` and `>` coerce a side that
/// isn't a string.
#[must_use]
pub fn to_number(v: Option<&Value>) -> f64 {
    match v {
        None | Some(Value::Array(_) | Value::Object(_)) => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => f64::from(u8::from(*b)),
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => number(s),
    }
}

/// A JS number as JSON (NaN and the infinities as `null`, as `JSON.stringify` writes them);
/// [`stringify`] prints it as JS does (`3`, not `3.0`).
#[must_use]
pub fn num_value(n: f64) -> Value {
    serde_json::Number::from_f64(n).map_or(Value::Null, Value::Number)
}
