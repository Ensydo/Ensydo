//! A MessagePack body read whole before it's read as its type, for the core's WASM: `rmp_serde`
//! compiles its reader again for every type and every field's type (about 40 KB gzipped for the
//! sync answers). Here it's compiled once, for [`Tree`], and what reads each type from the tree is
//! small. The bytes are still read by `rmp_serde` alone.

use std::fmt;

use rmp_serde::decode::Error;
use serde::de::{
    Deserialize, DeserializeSeed, Deserializer, EnumAccess, Error as _, IgnoredAny, MapAccess,
    SeqAccess, Unexpected, VariantAccess, Visitor,
};
use serde::forward_to_deserialize_any;

/// Room made for a list before its items are there: its length is only what the body says.
const MAX_RESERVED: usize = 1024;

/// A MessagePack value; text and bytes stay in the body.
#[derive(Debug)]
pub(super) enum Tree<'de> {
    Nil,
    Bool(bool),
    Unsigned(u64),
    Signed(i64),
    Float(f64),
    Str(&'de str),
    /// Bytes, or text that isn't UTF-8 (as `rmp_serde` hands it on).
    Bytes(&'de [u8]),
    List(Vec<Tree<'de>>),
    Map(Vec<(Tree<'de>, Tree<'de>)>),
    /// An extension value: no field of the protocol is one, an unknown field may be.
    Extension,
}

impl<'de> Deserialize<'de> for Tree<'de> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Read;
        impl<'de> Visitor<'de> for Read {
            type Value = Tree<'de>;

            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("a MessagePack value")
            }
            fn visit_unit<E>(self) -> Result<Self::Value, E> {
                Ok(Tree::Nil)
            }
            fn visit_bool<E>(self, v: bool) -> Result<Self::Value, E> {
                Ok(Tree::Bool(v))
            }
            fn visit_u64<E>(self, v: u64) -> Result<Self::Value, E> {
                Ok(Tree::Unsigned(v))
            }
            fn visit_i64<E>(self, v: i64) -> Result<Self::Value, E> {
                Ok(Tree::Signed(v))
            }
            fn visit_f64<E>(self, v: f64) -> Result<Self::Value, E> {
                Ok(Tree::Float(v))
            }
            fn visit_borrowed_str<E>(self, v: &'de str) -> Result<Self::Value, E> {
                Ok(Tree::Str(v))
            }
            fn visit_borrowed_bytes<E>(self, v: &'de [u8]) -> Result<Self::Value, E> {
                Ok(Tree::Bytes(v))
            }
            fn visit_newtype_struct<D: Deserializer<'de>>(
                self,
                extension: D,
            ) -> Result<Self::Value, D::Error> {
                IgnoredAny::deserialize(extension).map(|_| Tree::Extension)
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
                let mut list = Vec::with_capacity(seq.size_hint().unwrap_or(0).min(MAX_RESERVED));
                while let Some(item) = seq.next_element()? {
                    list.push(item);
                }
                Ok(Tree::List(list))
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut list = Vec::with_capacity(map.size_hint().unwrap_or(0).min(MAX_RESERVED));
                while let Some(entry) = map.next_entry()? {
                    list.push(entry);
                }
                Ok(Tree::Map(list))
            }
        }
        deserializer.deserialize_any(Read)
    }
}

/// Reads a type from the tree, with the same calls to its visitor as `rmp_serde` makes.
#[derive(Clone, Copy)]
pub(super) struct From<'t, 'de>(pub(super) &'t Tree<'de>);

impl<'de> Deserializer<'de> for From<'_, 'de> {
    type Error = Error;

    fn deserialize_any<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Error> {
        match self.0 {
            Tree::Nil => visitor.visit_unit(),
            Tree::Bool(v) => visitor.visit_bool(*v),
            Tree::Unsigned(v) => visitor.visit_u64(*v),
            Tree::Signed(v) => visitor.visit_i64(*v),
            Tree::Float(v) => visitor.visit_f64(*v),
            Tree::Str(v) => visitor.visit_borrowed_str(v),
            Tree::Bytes(v) => visitor.visit_borrowed_bytes(v),
            Tree::Extension => Err(Error::invalid_type(
                Unexpected::Other("an extension"),
                &visitor,
            )),
            Tree::List(list) => {
                let mut items = Items(list.iter());
                let read = visitor.visit_seq(&mut items)?;
                all_read(list.len(), items.0.len())?;
                Ok(read)
            }
            Tree::Map(map) => {
                let mut entries = Entries(map.iter(), None);
                let read = visitor.visit_map(&mut entries)?;
                all_read(map.len(), entries.0.len())?;
                Ok(read)
            }
        }
    }

    fn deserialize_option<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Error> {
        match self.0 {
            Tree::Nil => visitor.visit_none(),
            _ => visitor.visit_some(self),
        }
    }

    fn deserialize_enum<V: Visitor<'de>>(
        self,
        _: &'static str,
        _: &'static [&'static str],
        visitor: V,
    ) -> Result<V::Value, Error> {
        visitor.visit_enum(self)
    }

    fn deserialize_newtype_struct<V: Visitor<'de>>(
        self,
        _: &'static str,
        visitor: V,
    ) -> Result<V::Value, Error> {
        visitor.visit_newtype_struct(self)
    }

    fn deserialize_seq<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Error> {
        match self.0 {
            // `rmp_serde` takes bytes for a list of numbers, so none for an empty list.
            Tree::Bytes(bytes) => {
                let list = bytes.iter().map(|b| Tree::Unsigned((*b).into()));
                From(&Tree::List(list.collect())).deserialize_any(visitor)
            }
            _ => self.deserialize_any(visitor),
        }
    }

    fn deserialize_struct<V: Visitor<'de>>(
        self,
        _: &'static str,
        _: &'static [&'static str],
        visitor: V,
    ) -> Result<V::Value, Error> {
        self.deserialize_seq(visitor)
    }

    fn deserialize_ignored_any<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Error> {
        visitor.visit_unit()
    }

    forward_to_deserialize_any! {
        bool i8 i16 i32 i64 u8 u16 u32 u64 f32 f64 char str string bytes byte_buf unit
        unit_struct tuple tuple_struct map identifier
    }
}

/// The protocol's enums are names only, without a value. (`rmp_serde` would take `{ name: nil }`
/// too, which nothing writes.)
impl<'de> EnumAccess<'de> for From<'_, 'de> {
    type Error = Error;
    type Variant = NameOnly;

    fn variant_seed<S: DeserializeSeed<'de>>(self, seed: S) -> Result<(S::Value, NameOnly), Error> {
        Ok((seed.deserialize(self)?, NameOnly))
    }
}

/// An enum's variant that has no value.
pub(super) struct NameOnly;

impl<'de> VariantAccess<'de> for NameOnly {
    type Error = Error;

    fn unit_variant(self) -> Result<(), Error> {
        Ok(())
    }

    fn newtype_variant_seed<S: DeserializeSeed<'de>>(self, _: S) -> Result<S::Value, Error> {
        Err(Error::custom("a variant with a value"))
    }

    fn tuple_variant<V: Visitor<'de>>(self, _: usize, _: V) -> Result<V::Value, Error> {
        Err(Error::custom("a variant with a value"))
    }

    fn struct_variant<V: Visitor<'de>>(
        self,
        _: &'static [&'static str],
        _: V,
    ) -> Result<V::Value, Error> {
        Err(Error::custom("a variant with a value"))
    }
}

/// A list or map with more than its type takes is an error, as in `rmp_serde`.
fn all_read(len: usize, left: usize) -> Result<(), Error> {
    if left == 0 {
        return Ok(());
    }
    Err(Error::invalid_length(len, &"fewer"))
}

/// A list's items.
struct Items<'t, 'de>(std::slice::Iter<'t, Tree<'de>>);

impl<'de> SeqAccess<'de> for Items<'_, 'de> {
    type Error = Error;

    fn next_element_seed<S: DeserializeSeed<'de>>(
        &mut self,
        seed: S,
    ) -> Result<Option<S::Value>, Error> {
        self.0.next().map(|v| seed.deserialize(From(v))).transpose()
    }

    fn size_hint(&self) -> Option<usize> {
        Some(self.0.len())
    }
}

/// A map's entries, and the value of the last key read.
struct Entries<'t, 'de>(
    std::slice::Iter<'t, (Tree<'de>, Tree<'de>)>,
    Option<&'t Tree<'de>>,
);

impl<'de> MapAccess<'de> for Entries<'_, 'de> {
    type Error = Error;

    fn next_key_seed<K: DeserializeSeed<'de>>(
        &mut self,
        seed: K,
    ) -> Result<Option<K::Value>, Error> {
        let Some((key, value)) = self.0.next() else {
            return Ok(None);
        };
        self.1 = Some(value);
        seed.deserialize(From(key)).map(Some)
    }

    fn next_value_seed<S: DeserializeSeed<'de>>(&mut self, seed: S) -> Result<S::Value, Error> {
        let value = self
            .1
            .take()
            .ok_or_else(|| Error::custom("a value without its key"))?;
        seed.deserialize(From(value))
    }

    fn size_hint(&self) -> Option<usize> {
        Some(self.0.len())
    }
}
