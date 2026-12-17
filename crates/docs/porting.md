# Porting from TS

Part of [crates/AGENTS.md](../AGENTS.md), the Rust workspace's index. How a port keeps parity with the TS it replaces: doc comments, byte parity, the JS quirks and their known gaps.

- **Every ported function names its TS source and its fixtures** in its doc comment, e.g.
  ``/// `merge.ts` `mergeFields`; fixtures: `fixtures/json/merge.*`.``, so parity gaps show up
  in review.
- Byte parity: serializing a parsed value gives the bytes TS gives. For `ensydo-types` that means
  the valibot schema's field order (`v.parse` output), absent optionals left out, and for
  payloads the unknown keys TS keeps (`keepUnknown`) in each object's `extra`, after the known
  ones. Responses follow the order the server builds them in.
- JS quirks have helpers in `ensydo-types/src/js.rs`: `JsNumber` (`1`, not `1.0`), `Num<N>` and
  `True` (literals), `Record` (a JS object as a map, key order kept), `nullable` (absent vs
  `null`), `present` (`v.unknown()` keeps a `null`). Known gaps, for the ports that need them:
  - numbers in JSON: JS writes plain digits from 1e-6 up to 1e21, serde_json uses exponents
    earlier (`1e-6`) and writes integral values from 2^53 with `.0` (`JsNumber`'s doc);
  - integer-like keys (`"2024"`): JS puts them first in any object it builds; Rust keeps the
    order it read (`Record`'s doc);
  - lone UTF-16 surrogates in strings, and UTF-16 lengths (valibot's `maxLength` counts UTF-16
    code units).
  - JSON that `JSON.parse` takes and serde_json doesn't (numbers beyond f64, lone surrogates,
    nesting past 128): `sharing.rs` `openSpaceKey` refuses such a message as `BadShareError`,
    where TS may open it; it also refuses key versions above 2^53, which valibot takes.
- Requests are typed in the form the server reads (`v.parse` output), key blobs in the PUT form:
  the TS client and the GET answer order some keys differently (the modules' docs).
- Parsing checks the shape only; the schemas' value checks (lengths, regexes, ranges) come with
  the code that relies on them. One leniency: a required nullable key that's missing
  (`Due.time`) reads as `null`, where TS rejects the payload.
- MessagePack goes through `ensydo_types::wire` (structs as maps, as `wire.ts`), never
  `rmp_serde::to_vec` (structs as arrays, which the server refuses).
