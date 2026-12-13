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

/// JS `String(n)` (`Number::toString(10)`, ECMA-262 6.1.6.1.20): the shortest digits that read
/// back as `n` (ties to even, as the spec says, through `ryu-js`), plain from 1e-6 up to 1e21.
#[must_use]
pub fn number_to_string(n: f64) -> String {
    ryu_js::Buffer::new().format(n).to_owned()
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
        Value::Object(map) => {
            out.push('{');
            for (i, (k, v)) in map.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                quote(k, out);
                out.push(':');
                write(v, out);
            }
            out.push('}');
        }
    }
}

/// `JSON.stringify(value)`, byte for byte, keys in the order they're in.
#[must_use]
pub fn stringify(value: &Value) -> String {
    let mut out = String::new();
    write(value, &mut out);
    out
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
