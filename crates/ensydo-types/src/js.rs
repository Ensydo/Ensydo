//! Building blocks for matching what JavaScript writes: numbers, literals, `null` vs absent.

use serde::de::{Error as _, Unexpected};
use serde::{Deserialize, Deserializer, Serialize, Serializer};

/// A JS `number` with no integer check in its schema (valibot `v.number()`).
///
/// JS writes an integral number without a fraction (`1`, not `1.0`), in JSON and in
/// MessagePack (as an int). This does the same below 2^53; other values are written as `f64`.
///
/// Gap (JSON only; MessagePack writes the f64's bits): JS writes plain digits from 1e-6 up to
/// 1e21, serde_json switches to exponents earlier, e.g. `0.000001` (JS) vs `1e-6`, and integral
/// values from 2^53 up (`9007199254740992` vs `9007199254740992.0`). The same holds for numbers
/// kept in `extra`. No field typed `JsNumber` today holds such values (`textV`, history `at`).
#[derive(Debug, Clone, Copy, PartialEq, PartialOrd, Default)]
pub struct JsNumber(pub f64);

/// 2^53: integers below it are exact in an f64, as in JS.
const MAX_SAFE: f64 = 9_007_199_254_740_992.0;

impl Serialize for JsNumber {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let n = self.0;
        if n.is_finite() && n.fract() == 0.0 && n.abs() < MAX_SAFE {
            #[expect(
                clippy::cast_possible_truncation,
                reason = "integral and below 2^53, checked above: exact as i64"
            )]
            let i = n as i64;
            // -0 is written as 0, as JSON.stringify and msgpack's encoder do.
            s.serialize_i64(i)
        } else {
            s.serialize_f64(n)
        }
    }
}

impl<'de> Deserialize<'de> for JsNumber {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        f64::deserialize(d).map(JsNumber)
    }
}

impl From<f64> for JsNumber {
    fn from(n: f64) -> Self {
        JsNumber(n)
    }
}

/// A number literal (valibot `v.literal(N)`): reads only `N`, writes `N`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Default)]
pub struct Num<const N: u64>;

impl<const N: u64> Serialize for Num<N> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_u64(N)
    }
}

impl<'de, const N: u64> Deserialize<'de> for Num<N> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let n = f64::deserialize(d)?;
        #[expect(
            clippy::cast_precision_loss,
            reason = "N is a small literal (a schema version, a flag): exact in f64"
        )]
        let want = N as f64;
        if n.to_bits() == want.to_bits() {
            Ok(Num)
        } else {
            Err(D::Error::invalid_value(
                Unexpected::Float(n),
                &"the literal number",
            ))
        }
    }
}

/// The literal `true` (valibot `v.literal(true)`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Default)]
pub struct True;

impl Serialize for True {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_bool(true)
    }
}

impl<'de> Deserialize<'de> for True {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        if bool::deserialize(d)? {
            Ok(True)
        } else {
            Err(D::Error::invalid_value(Unexpected::Bool(false), &"true"))
        }
    }
}

/// For `v.optional(v.nullable(T))` fields, typed `Option<Option<T>>`: absent is `None`, `null`
/// is `Some(None)`. Use with
/// `#[serde(default, skip_serializing_if = "Option::is_none", with = "crate::js::nullable")]`.
pub mod nullable {
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    /// Writes `Some(None)` as `null` (`None` is skipped by `skip_serializing_if`).
    pub fn serialize<T: Serialize, S: Serializer>(
        v: &Option<Option<T>>,
        s: S,
    ) -> Result<S::Ok, S::Error> {
        match v {
            Some(inner) => inner.serialize(s),
            None => s.serialize_none(),
        }
    }

    /// A present key (`null` too) is `Some`; serde's `default` makes a missing one `None`.
    pub fn deserialize<'de, T: Deserialize<'de>, D: Deserializer<'de>>(
        d: D,
    ) -> Result<Option<Option<T>>, D::Error> {
        Option::<T>::deserialize(d).map(Some)
    }
}

/// A hybrid logical clock timestamp (`packages/core/src/hlc.ts`), as text. Whether it's
/// well-formed and not from the future (`isHlc`, which reads the clock) is the HLC port's check.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Hlc(pub String);

/// A JS object used as a map (valibot `v.record`, `Record<string, T>`): keys stay in the order
/// they were written, as `JSON.stringify` and MessagePack's encoder keep them. A repeated key
/// keeps its first place and takes the last value, as `JSON.parse` does.
///
/// Gap: JS puts integer-like keys (`"2024"`) first, in ascending order, in any object it builds.
/// Reading what JS wrote and writing it back is exact; a record (e.g. `tagColors`, keyed by tag
/// name) or `extra` that Rust builds or extends with such keys isn't ordered as JS would.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Record<V>(pub Vec<(String, V)>);

impl<V> Record<V> {
    /// The value under `key`.
    pub fn get(&self, key: &str) -> Option<&V> {
        self.0.iter().find(|(k, _)| k == key).map(|(_, v)| v)
    }

    /// Sets `key`: in its place if it's there, else at the end.
    pub fn insert(&mut self, key: String, value: V) {
        match self.0.iter_mut().find(|(k, _)| *k == key) {
            Some(slot) => slot.1 = value,
            None => self.0.push((key, value)),
        }
    }
}

impl<V: Serialize> Serialize for Record<V> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.collect_map(self.0.iter().map(|(k, v)| (k, v)))
    }
}

impl<'de, V: Deserialize<'de>> Deserialize<'de> for Record<V> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct Visit<V>(std::marker::PhantomData<V>);
        impl<'de, V: Deserialize<'de>> serde::de::Visitor<'de> for Visit<V> {
            type Value = Record<V>;
            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("an object")
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(
                self,
                mut m: A,
            ) -> Result<Self::Value, A::Error> {
                let mut out = Record(Vec::new());
                while let Some((k, v)) = m.next_entry::<String, V>()? {
                    out.insert(k, v);
                }
                Ok(out)
            }
        }
        d.deserialize_map(Visit(std::marker::PhantomData))
    }
}

/// For `v.optional(v.unknown())` fields, typed `Option<serde_json::Value>`: a present `null`
/// stays `Some(Value::Null)` instead of reading as absent. Use with
/// `#[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "crate::js::present")]`.
///
/// # Errors
/// When the value doesn't parse as `T`.
pub fn present<'de, T: Deserialize<'de>, D: Deserializer<'de>>(
    d: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}
