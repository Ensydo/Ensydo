//! Port of the TS core's `rekey.ts`: where records with derived IDs belong. The personal
//! space's are keyed with the user's ID key, a list's member and habit log records with the
//! list's ID key (`ListFields.idKey`). Records under IDs of an earlier generation move there once
//! (`SyncEngine::rekey`): legacy derived IDs (unkeyed hashes of public values, which the server
//! could work out and match between people) and IDs keyed with todo's labels
//! ([`crate::legacy_labels`]); docs/architecture/records.md, "Derived IDs".
//!
//! Also holds `isLegacyDerivedId`, `isOldKeyedId` and `isOldDerivedId` of `protocol.ts`, which
//! nothing else in the Rust workspace has yet.

use std::collections::BTreeMap;

use serde_json::Value;
use zeroize::Zeroizing;

use crate::keys::{KeyError, record_ids};
use crate::legacy_labels::{legacy_record_ids, old_keyed_record_ids};
use crate::merge::Obj;

/// A list's ID key (`ListFields.idKey`): TS takes any length a list record holds, so a vector.
pub type ListKey = Zeroizing<Vec<u8>>;

/// The character at UTF-16 index `i`, as JS's `id[i]` (`None`: `undefined`).
fn unit_at(id: &str, i: usize) -> Option<u16> {
    id.encode_utf16().nth(i)
}

/// `'89ab'.includes(id[19] ?? '')`-style test: `undefined` counts as `''`, which every string
/// includes.
fn variant_in(id: &str, set: &str) -> bool {
    match unit_at(id, 19) {
        None => true,
        Some(u) => char::from_u32(u32::from(u)).is_some_and(|c| set.contains(c)),
    }
}

/// `isLegacyDerivedId`: a record ID that is a UUIDv8 with variant bits 10 (unkeyed hash).
#[must_use]
pub fn is_legacy_derived_id(id: &str) -> bool {
    unit_at(id, 14) == Some(u16::from(b'8')) && variant_in(id, "89ab")
}

/// `isOldKeyedId`: a record ID keyed with todo's labels (UUIDv8, variant bits 111).
#[must_use]
pub fn is_old_keyed_id(id: &str) -> bool {
    unit_at(id, 14) == Some(u16::from(b'8')) && variant_in(id, "ef")
}

/// `isOldDerivedId`: a derived record ID of an earlier generation, unkeyed or keyed with todo's
/// labels: where it's a derived record's, it moves to the current one and the old copy is
/// forgotten.
#[must_use]
pub fn is_old_derived_id(id: &str) -> bool {
    is_legacy_derived_id(id) || is_old_keyed_id(id)
}

/// `RekeyContext.listIdKey`: a list's ID key, if it has one. TS's is a callback; the engine's is
/// a map filled before ([`ListKeyMap`]).
#[expect(
    async_fn_in_trait,
    reason = "the kernel names no executor; the shell's futures stay local"
)]
pub trait ListIdKeys {
    /// The list's ID key, or `None`.
    async fn list_id_key(&self, list_id: &str) -> Option<ListKey>;
}

/// `listKeys` of `rekey`: the list ID keys looked up beforehand, as [`ListIdKeys`].
#[derive(Default)]
pub struct ListKeyMap(pub BTreeMap<String, Option<ListKey>>);

impl ListIdKeys for ListKeyMap {
    async fn list_id_key(&self, list_id: &str) -> Option<ListKey> {
        self.0.get(list_id).cloned().flatten()
    }
}

/// `RekeyContext`: what working out a record's keyed ID takes.
pub struct RekeyContext<'a, L: ListIdKeys> {
    /// The user's personal space.
    pub personal_space: &'a str,
    /// The user's ID key (`deriveIdKey`).
    pub id_key: &'a [u8],
    /// The one from before, todo's (`deriveOldIdKey`), to tell seen marks' epochs.
    pub old_id_key: &'a [u8],
    /// The sync epoch seen marks belong to.
    pub epoch: Option<&'a str>,
    /// A list's ID key, if it has one.
    pub list_keys: &'a L,
}

/// `canonicalId`'s answer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CanonicalId {
    /// `null`: not such a record (a random ID), or its list has no ID key yet.
    NotRekeyed,
    /// `'drop'`: an old copy nothing reads (a seen mark of an earlier sync epoch), which just
    /// goes.
    Drop,
    /// The ID it belongs under.
    To(String),
}

/// The types whose records have derived IDs in a list's space (`LIST_DERIVED`).
fn is_list_derived(kind: &str) -> bool {
    matches!(kind, "member" | "habitLog")
}

/// The personal space's types whose records have derived IDs (`PERSONAL_DERIVED`; all others
/// have random ones).
fn is_personal_derived(kind: &str) -> bool {
    matches!(
        kind,
        "key"
            | "settings"
            | "contact"
            | "agent"
            | "placement"
            | "owner"
            | "notify"
            | "listLayout"
            | "read"
            | "follow"
            | "reminderSeen"
            | "device"
            | "habitPrefs"
            | "seen"
            | "looked"
            | "habitLog"
            | "invited"
            | "expected"
            | "viewLink"
    )
}

/// `mayNeedRekey`: whether a record may be somewhere other than where its ID should put it: one
/// under a derived ID of an earlier generation ([`is_old_derived_id`]), or a list's member or
/// habit log record (its list's ID key may have changed: two members set one at once; or its ID
/// has todo's labels).
#[must_use]
pub fn may_need_rekey(id: &str, payload: Option<&Obj>) -> bool {
    let kind = payload
        .and_then(|p| p.get("type"))
        .and_then(Value::as_str)
        .filter(|t| !t.is_empty());
    kind.is_some_and(|kind| is_old_derived_id(id) || is_list_derived(kind))
}

fn field<'p>(p: &'p Obj, name: &str) -> Option<&'p Value> {
    p.get("fields")?.as_object()?.get(name)
}

fn str_field<'p>(p: &'p Obj, name: &str) -> Option<&'p str> {
    field(p, name)?.as_str()
}

/// `canonicalId`: the ID a record with a derived ID belongs under, from what's in it. A payload
/// that lacks the fields its ID is made of (TS reads them from a validated payload) is
/// [`CanonicalId::NotRekeyed`].
///
/// # Errors
/// For an ID key longer than 64 bytes.
pub async fn canonical_id<L: ListIdKeys>(
    ctx: &RekeyContext<'_, L>,
    space_id: &str,
    id: &str,
    payload: &Obj,
) -> Result<CanonicalId, KeyError> {
    use CanonicalId::{Drop, NotRekeyed, To};
    let p = payload;
    let kind = p.get("type").and_then(Value::as_str).unwrap_or("");
    let year_of = || field(p, "year").and_then(Value::as_i64);
    if space_id != ctx.personal_space {
        if !is_list_derived(kind) {
            return Ok(NotRekeyed);
        }
        let Some(key) = ctx.list_keys.list_id_key(space_id).await else {
            return Ok(NotRekeyed);
        };
        return Ok(match kind {
            "member" => match str_field(p, "user") {
                Some(user) => To(record_ids::member(&key, user)?),
                None => NotRekeyed,
            },
            "habitLog" => match (str_field(p, "habit"), str_field(p, "user"), year_of()) {
                (Some(habit), Some(user), Some(year)) => {
                    To(record_ids::habit_log(&key, habit, user, year)?)
                }
                _ => NotRekeyed,
            },
            _ => NotRekeyed,
        });
    }
    if !is_personal_derived(kind) || !is_old_derived_id(id) {
        return Ok(NotRekeyed);
    }
    let k = ctx.id_key;
    let s = |name: &str| str_field(p, name);
    let made = match kind {
        "key" => {
            let space = p.get("spaceId").and_then(Value::as_str);
            let version = p.get("version").and_then(Value::as_u64);
            match (space, version) {
                (Some(space), Some(version)) => Some(record_ids::key(k, space, version)),
                _ => None,
            }
        }
        "settings" => Some(record_ids::settings(k)),
        "contact" => s("userId").map(|v| record_ids::contact(k, v)),
        "agent" => s("agentId").map(|v| record_ids::agent(k, v)),
        "placement" => s("list").map(|v| record_ids::placement(k, v)),
        "owner" => s("list").map(|v| record_ids::owner(k, v)),
        "notify" => s("list").map(|v| record_ids::notify(k, v)),
        "listLayout" => s("list").map(|v| record_ids::list_layout(k, v)),
        "read" => s("item").map(|v| record_ids::read(k, v)),
        "follow" => s("item").map(|v| record_ids::follow(k, v)),
        "reminderSeen" => s("item").map(|v| record_ids::reminder_seen(k, v)),
        "device" => s("device").map(|v| record_ids::device(k, v)),
        "habitPrefs" => s("habit").map(|v| record_ids::habit_prefs(k, v)),
        "habitLog" => match (s("habit"), s("user"), year_of()) {
            (Some(habit), Some(user), Some(year)) => {
                Some(record_ids::habit_log(k, habit, user, year))
            }
            _ => None,
        },
        "invited" => match (s("list"), s("email")) {
            (Some(list), Some(email)) => Some(record_ids::invited(k, list, email)),
            _ => None,
        },
        "expected" => match (s("list"), s("from")) {
            (Some(list), Some(from)) => Some(record_ids::expected(k, list, from)),
            _ => None,
        },
        "viewLink" => s("list").map(|v| record_ids::view_link(k, v)),
        "seen" | "looked" => {
            let Some(space) = s("space") else {
                return Ok(NotRekeyed);
            };
            let epoch = ctx.epoch;
            // The epoch is in the ID only: a mark of this one moves, one of an earlier epoch (or
            // from before epochs) holds seqs of another history and goes.
            let was = match (is_legacy_derived_id(id), kind) {
                (true, "seen") => legacy_record_ids::seen(ctx.personal_space, space, epoch)?,
                (true, _) => legacy_record_ids::looked(ctx.personal_space, space, epoch)?,
                (false, "seen") => old_keyed_record_ids::seen(ctx.old_id_key, space, epoch)?,
                (false, _) => old_keyed_record_ids::looked(ctx.old_id_key, space, epoch)?,
            };
            if was != id {
                return Ok(Drop);
            }
            Some(if kind == "seen" {
                record_ids::seen(k, space, epoch)
            } else {
                record_ids::looked(k, space, epoch)
            })
        }
        _ => None,
    };
    Ok(match made {
        Some(to) => To(to?),
        None => NotRekeyed,
    })
}

#[cfg(test)]
mod tests {
    use std::pin::pin;
    use std::task::{Context, Poll, Waker};

    use serde_json::json;

    use super::*;

    /// Runs a future that never waits (the map's lookups don't).
    fn now<F: Future>(f: F) -> F::Output {
        let mut cx = Context::from_waker(Waker::noop());
        match pin!(f).poll(&mut cx) {
            Poll::Ready(out) => out,
            Poll::Pending => panic!("waited"),
        }
    }

    fn obj(v: Value) -> Obj {
        match v {
            Value::Object(o) => o,
            _ => panic!("not an object"),
        }
    }

    #[test]
    fn tells_id_generations_as_ts() {
        let legacy = "00000000-0000-8000-8000-000000000000";
        let keyed = "00000000-0000-8000-e000-000000000000";
        let random = "00000000-0000-4000-8000-000000000000";
        assert!(is_legacy_derived_id(legacy) && !is_old_keyed_id(legacy));
        assert!(is_old_keyed_id(keyed) && !is_legacy_derived_id(keyed));
        assert!(!is_old_derived_id(random));
        // `id[19] ?? ''`: '' is in every string, so a short ID with an 8 at 14 counts as both.
        assert!(is_legacy_derived_id("00000000-0000-8") && is_old_keyed_id("00000000-0000-8"));
        assert!(!is_old_derived_id("00000000-0000"));
        assert!(!is_old_derived_id(""));
    }

    #[test]
    fn may_need_rekey_as_ts() {
        let legacy = "00000000-0000-8000-8000-000000000000";
        let random = "00000000-0000-4000-8000-000000000000";
        let task = obj(json!({"type": "item"}));
        let member = obj(json!({"type": "member"}));
        let untyped = obj(json!({"type": ""}));
        assert!(may_need_rekey(legacy, Some(&task)));
        assert!(!may_need_rekey(random, Some(&task)));
        assert!(may_need_rekey(random, Some(&member)));
        // `!!type`: none, or '', is no.
        assert!(!may_need_rekey(legacy, None));
        assert!(!may_need_rekey(legacy, Some(&untyped)));
    }

    #[test]
    fn seen_marks_move_or_go_by_epoch() {
        let id_key = [1u8; 32];
        let old_id_key = [2u8; 32];
        let personal = "11111111-1111-4111-8111-111111111111";
        let space = "22222222-2222-4222-8222-222222222222";
        let keys = ListKeyMap::default();
        let ctx = |epoch| RekeyContext {
            personal_space: personal,
            id_key: &id_key,
            old_id_key: &old_id_key,
            epoch,
            list_keys: &keys,
        };
        let seen = obj(json!({"type": "seen", "fields": {"space": space}}));
        let old = old_keyed_record_ids::seen(&old_id_key, space, Some("e1")).unwrap();
        assert_eq!(
            now(canonical_id(&ctx(Some("e1")), personal, &old, &seen)).unwrap(),
            CanonicalId::To(record_ids::seen(&id_key, space, Some("e1")).unwrap())
        );
        assert_eq!(
            now(canonical_id(&ctx(Some("e2")), personal, &old, &seen)).unwrap(),
            CanonicalId::Drop
        );
        let looked = obj(json!({"type": "looked", "fields": {"space": space}}));
        let old = old_keyed_record_ids::looked(&old_id_key, space, Some("e1")).unwrap();
        assert_eq!(
            now(canonical_id(&ctx(Some("e1")), personal, &old, &looked)).unwrap(),
            CanonicalId::To(record_ids::looked(&id_key, space, Some("e1")).unwrap())
        );
        assert_eq!(
            now(canonical_id(&ctx(Some("e2")), personal, &old, &looked)).unwrap(),
            CanonicalId::Drop
        );
        let legacy = legacy_record_ids::seen(personal, space, None).unwrap();
        assert_eq!(
            now(canonical_id(&ctx(None), personal, &legacy, &seen)).unwrap(),
            CanonicalId::To(record_ids::seen(&id_key, space, None).unwrap())
        );
        // A list's member record, with no ID key for the list: stays.
        let member = obj(json!({"type": "member", "fields": {"user": personal}}));
        assert_eq!(
            now(canonical_id(&ctx(None), space, &legacy, &member)).unwrap(),
            CanonicalId::NotRekeyed
        );
    }

    /// Records of an account from before today's IDs (`seen` and `looked`: above): each kind is found again under today's ID.
    /// One left behind is a setting, a contact or a habit's days gone from every screen.
    #[test]
    fn every_personal_record_of_before_moves_to_the_id_it_is_looked_up_by() {
        let k: &[u8] = &[1u8; 32];
        let personal = "11111111-1111-4111-8111-111111111111";
        let keys = ListKeyMap::default();
        let ctx = RekeyContext {
            personal_space: personal,
            id_key: k,
            old_id_key: &[2u8; 32],
            epoch: None,
            list_keys: &keys,
        };
        let f = |fields: Value| json!({"fields": fields});
        let moved = [
            (
                "key",
                json!({"spaceId": "l", "version": 3}),
                record_ids::key(k, "l", 3),
            ),
            ("settings", f(json!({})), record_ids::settings(k)),
            (
                "contact",
                f(json!({"userId": "u"})),
                record_ids::contact(k, "u"),
            ),
            (
                "agent",
                f(json!({"agentId": "a"})),
                record_ids::agent(k, "a"),
            ),
            (
                "placement",
                f(json!({"list": "l"})),
                record_ids::placement(k, "l"),
            ),
            ("owner", f(json!({"list": "l"})), record_ids::owner(k, "l")),
            (
                "notify",
                f(json!({"list": "l"})),
                record_ids::notify(k, "l"),
            ),
            (
                "listLayout",
                f(json!({"list": "l"})),
                record_ids::list_layout(k, "l"),
            ),
            ("read", f(json!({"item": "i"})), record_ids::read(k, "i")),
            (
                "follow",
                f(json!({"item": "i"})),
                record_ids::follow(k, "i"),
            ),
            (
                "reminderSeen",
                f(json!({"item": "i"})),
                record_ids::reminder_seen(k, "i"),
            ),
            (
                "device",
                f(json!({"device": "d"})),
                record_ids::device(k, "d"),
            ),
            (
                "habitPrefs",
                f(json!({"habit": "h"})),
                record_ids::habit_prefs(k, "h"),
            ),
            (
                "habitLog",
                f(json!({"habit": "h", "user": "u", "year": 2026})),
                record_ids::habit_log(k, "h", "u", 2026),
            ),
            (
                "invited",
                f(json!({"list": "l", "email": "e@example.org"})),
                record_ids::invited(k, "l", "e@example.org"),
            ),
            (
                "expected",
                f(json!({"list": "l", "from": "u"})),
                record_ids::expected(k, "l", "u"),
            ),
            (
                "viewLink",
                f(json!({"list": "l"})),
                record_ids::view_link(k, "l"),
            ),
        ];
        for (kind, mut payload, to) in moved {
            payload["type"] = json!(kind);
            for old in [
                "00000000-0000-8000-8000-000000000000",
                "00000000-0000-8000-e000-000000000000",
            ] {
                assert_eq!(
                    now(canonical_id(&ctx, personal, old, &obj(payload.clone()))).unwrap(),
                    CanonicalId::To(to.clone().unwrap()),
                    "{kind}"
                );
            }
        }
    }
}
