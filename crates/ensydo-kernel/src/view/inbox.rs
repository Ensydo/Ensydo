//! Which of the lists marked as the Inbox (`inbox` in their record) is this user's: every app
//! and the engine ask here, so they all pick the same one.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_types::protocol::{SpaceInfo, SpaceKind, SpaceRole};
use serde_json::Value;

use super::{Obj, Record, by_order, copy};
use crate::js::truthy;
use crate::merge::time_of;
use crate::sorted::CollectSorted as _;
use crate::sync::storage::LocalRecord;

/// Whose a list is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Whose {
    /// This user's, and as far as known nobody else was ever in it.
    Own,
    /// This user's, shared: others are in it, were (its key was replaced or is due to be) or are
    /// invited, or it has a live read-only link.
    Shared,
    /// Someone else's.
    Others,
}

/// [`SpaceInfo::inbox`]: no list is the Inbox.
pub(crate) const NONE: &str = "";
/// [`SpaceInfo::inbox`]: not known until the first sync is through.
pub(crate) const UNSURE: &str = "?";

/// The Inbox as the stored spaces note it ([`SpaceInfo::inbox`]).
pub(crate) fn noted(spaces: &[SpaceInfo]) -> Option<&str> {
    (spaces.iter())
        .find(|s| s.kind == SpaceKind::Personal)
        .and_then(|s| s.inbox.as_deref())
}

/// Whether the first sync has yet to say which list is the Inbox: none may be made until then.
#[must_use]
pub fn inbox_unsure(spaces: &[SpaceInfo]) -> bool {
    noted(spaces) == Some(UNSURE)
}

/// Whose each list is, as of the last pull ([`SyncEngine::spaces`]). A list it doesn't name isn't
/// on the server yet (made here, or no server at all).
///
/// [`SyncEngine::spaces`]: crate::sync::engine::SyncEngine::spaces
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ListOwners {
    whose: BTreeMap<String, Whose>,
    /// The list the user's settings name as their Inbox ([`SpaceInfo::inbox`]).
    named: Option<String>,
    /// Whether a sync settled which list is the Inbox: then marks, which others can write, don't
    /// say it any more.
    settled: bool,
    /// Looking for another than the one they name, here or not: then no list others are in becomes
    /// the Inbox by its mark.
    chosen: bool,
    /// When this account got each list's first key (an HLC), as its own records say
    /// ([`Self::with_personal`]).
    since: BTreeMap<String, String>,
    /// The lists its own records say are this user's ([`Self::with_personal`]), so
    /// [`Whose::Own`] is certain.
    sure: BTreeSet<String>,
}

impl ListOwners {
    /// As these spaces say.
    #[must_use]
    pub fn of(spaces: &[SpaceInfo]) -> Self {
        let whose = |s: &SpaceInfo| match s.role {
            // (No list, whatever its record says.)
            _ if s.kind != SpaceKind::List => Whose::Others,
            SpaceRole::Owner if s.members <= 1 && s.link.is_none() && s.rekey.is_none() => {
                Whose::Own
            }
            SpaceRole::Owner => Whose::Shared,
            _ => Whose::Others,
        };
        let noted = noted(spaces);
        Self {
            whose: (spaces.iter())
                .filter(|s| s.kind != SpaceKind::Personal)
                .map(|s| (s.id.clone(), whose(s)))
                .collect_map(),
            settled: noted.is_some(),
            named: noted
                .filter(|id| !matches!(*id, NONE | UNSURE))
                .map(str::to_owned),
            ..Self::default()
        }
    }

    /// Nothing known but the list the settings name (a backup's).
    pub(crate) fn naming(named: Option<String>) -> Self {
        Self {
            chosen: named.is_some(),
            named,
            ..Self::default()
        }
    }

    /// Looking for another than the list the settings name (`chosen`: whether they name any, or
    /// may).
    #[must_use]
    pub(crate) fn unnamed(mut self, chosen: bool) -> Self {
        self.named = None;
        self.settled = false;
        self.chosen = chosen;
        self
    }

    /// With what this account's own records (the payloads of the personal space, which only the
    /// user writes; `me`: the user) say of its lists: the owner record whose a list is (one
    /// handed to them was made as another's Inbox, if it's marked: not theirs here), the
    /// invitations who was asked into it, and its keys that someone left it (it has a second one)
    /// and how long the list is here (as long as the first one).
    #[must_use]
    pub(crate) fn with_personal<'a>(
        mut self,
        me: &str,
        payloads: impl IntoIterator<Item = &'a Obj>,
    ) -> Self {
        for p in payloads {
            let text = |k: &str| p.get(k).and_then(Value::as_str);
            let field = |k: &str| {
                let f = p.get("fields")?.get(k)?.as_str()?;
                (!f.is_empty()).then_some(f)
            };
            match text("type") {
                Some("owner") => {
                    let Some(list) = field("list") else { continue };
                    // (`list` never changes, so its time is the record's: a user set later is
                    // whom it was handed to.)
                    let received = time_of(p, "user") > time_of(p, "list");
                    if field("user") != Some(me) || received {
                        self.whose.insert(list.to_owned(), Whose::Others);
                    } else if ["next", "prior", "giver"]
                        .iter()
                        .any(|k| field(k).is_some())
                    {
                        self.shared(list);
                    } else {
                        self.sure.insert(list.to_owned());
                    }
                }
                Some("inviteTimes") => {
                    if let Some(list) = field("list") {
                        self.shared(list);
                    }
                }
                Some("key") if text("from") != Some("profile") => {
                    let (Some(list), Some(t)) = (text("spaceId"), text("t")) else {
                        continue;
                    };
                    if p.get("version").and_then(Value::as_u64) != Some(1) {
                        self.shared(list);
                    }
                    let since = (self.since.entry(list.to_owned())).or_insert_with(|| t.to_owned());
                    if t < since.as_str() {
                        t.clone_into(since);
                    }
                }
                _ => {}
            }
        }
        self
    }

    /// Others are, were or may come to be in this list, if it's the user's.
    pub(crate) fn shared(&mut self, list: &str) {
        let whose = self.whose.entry(list.to_owned()).or_insert(Whose::Shared);
        if *whose == Whose::Own {
            *whose = Whose::Shared;
        }
    }

    /// Whether they say nobody else ever was in this list of the user's.
    pub(crate) fn is_own(&self, list: &str) -> bool {
        self.whose.get(list) == Some(&Whose::Own)
    }
}

/// A list whose record is marked as the Inbox.
#[derive(Debug, Clone)]
pub(crate) struct Marked {
    pub(crate) id: String,
    deleted: bool,
    /// Its `id` and `order`, as lists sort.
    at: Obj,
}

/// Whether these are an area's fields: it holds lists, no tasks.
fn is_area(fields: Option<&Value>) -> bool {
    fields.and_then(|f| f.get("kind")).and_then(Value::as_str) == Some("area")
}

/// The list this record is, if it's marked as the Inbox.
pub(crate) fn marked(id: &str, payload: Option<&Obj>) -> Option<Marked> {
    let p = payload.filter(|p| p.get("type").and_then(Value::as_str) == Some("list"))?;
    let f = p.get("fields").and_then(Value::as_object)?;
    if !truthy(f.get("inbox")) || is_area(p.get("fields")) {
        return None;
    }
    let mut at = Obj::new();
    at.insert("id".into(), id.into());
    copy(&mut at, f, "order");
    Some(Marked {
        id: id.to_owned(),
        deleted: truthy(f.get("deletedAt")),
        at,
    })
}

/// The Inbox: the list noted as it, marked or not, while it's here (`deleted`: whether a list is
/// in the trash, `None` without its record) and not in the trash; else none. Where a sync noted
/// that there is none, one not on the server yet (made here since) is it. Before any sync noted
/// it, and for the engine, which looks for one to note, the first by order of those marked as one
/// and not in the trash:
/// 1. of the user's own that nobody else is, was or is asked in (once the settings named any,
///    only where this account's own records say it's theirs);
/// 2. without one, of those not on the server yet;
/// 3. without one, and only while the settings never named any, the one of the user's own that
///    they share or shared (an Inbox shared on purpose), once the records of all their lists are
///    here: another may be it. Of several the one this account has had longest, where that's
///    known; else none.
///
/// The others are lists like any other (one a second device made too).
fn the_one(
    marked: &[Marked],
    owners: &ListOwners,
    deleted: impl Fn(&str) -> Option<bool>,
) -> Option<String> {
    if let Some(id) = &owners.named
        && deleted(id) == Some(false)
    {
        return Some(id.clone());
    }
    let first = |w: Option<Whose>| {
        let sure = |id: &str| w.is_none() || !owners.chosen || owners.sure.contains(id);
        marked
            .iter()
            .filter(|m| !m.deleted && owners.whose.get(&m.id).copied() == w && sure(&m.id))
            .min_by(|a, b| by_order(&a.at, &b.at))
            .map(|m| m.id.clone())
    };
    if owners.settled {
        return first(None).filter(|_| owners.named.is_none());
    }
    let all_here =
        || (owners.whose.iter()).all(|(id, w)| *w == Whose::Others || deleted(id).is_some());
    let shared = || {
        let all: Vec<&Marked> = (marked.iter())
            .filter(|m| !m.deleted && owners.whose.get(&m.id) == Some(&Whose::Shared))
            .collect();
        let longest = (all.iter())
            .filter_map(|m| Some((owners.since.get(&m.id)?, &m.id)))
            .min()
            .map(|(_, id)| id.clone());
        longest.or_else(|| match all[..] {
            [only] => Some(only.id.clone()),
            _ => None,
        })
    };
    first(Some(Whose::Own))
        .or_else(|| first(None))
        .or_else(|| shared().filter(|_| !owners.chosen && all_here()))
}

/// The lists that show as the Inbox: the one that is it ([`the_one`]) and those marked as it in
/// the trash, as long as nobody else is in them.
pub(crate) fn counted(
    marked: &[Marked],
    owners: &ListOwners,
    deleted: impl Fn(&str) -> Option<bool>,
) -> BTreeSet<String> {
    let trashed = marked
        .iter()
        .filter(|m| m.deleted && matches!(owners.whose.get(&m.id), Some(Whose::Own) | None))
        .map(|m| m.id.clone());
    trashed.chain(the_one(marked, owners, deleted)).collect()
}

/// Whether the list this record is is in the trash, or an area, so no Inbox (`None`: no list, or
/// it can't be read).
pub(crate) fn trashed(payload: Option<&Obj>) -> Option<bool> {
    let p = payload.filter(|p| p.get("type").and_then(Value::as_str) == Some("list"))?;
    let fields = p.get("fields");
    Some(is_area(fields) || truthy(fields.and_then(|f| f.get("deletedAt"))))
}

/// The Inbox among these lists' records (`(id, payload)`): [`the_one`].
pub(crate) fn pick<'a>(
    lists: impl IntoIterator<Item = (&'a str, Option<&'a Obj>)>,
    owners: &ListOwners,
) -> Option<String> {
    let mut here = BTreeMap::new();
    let mut all = Vec::new();
    for (id, payload) in lists {
        if let Some(deleted) = trashed(payload) {
            here.insert(id, deleted);
        }
        all.extend(marked(id, payload));
    }
    the_one(&all, owners, |id| here.get(id).copied())
}

/// [`pick`] among what the storage's `list_records` gives.
pub(crate) fn inbox_of(lists: &[LocalRecord], owners: &ListOwners) -> Option<String> {
    pick(
        lists
            .iter()
            .filter(|r| r.id == r.space_id)
            .map(|r| (r.id.as_str(), r.payload.as_ref())),
        owners,
    )
}

/// `view.ts` `inboxIdOf`: the Inbox's ID as the view finds it, or `None`. `records`: the lists'
/// records at least; `owners`: whose they are (read after the records).
#[must_use]
pub fn inbox_id_of<'a>(
    records: impl IntoIterator<Item = &'a Record>,
    owners: &ListOwners,
) -> Option<String> {
    pick(
        records
            .into_iter()
            .filter(|r| r.id == r.space_id)
            .map(|r| (r.id.as_str(), r.payload.as_ref())),
        owners,
    )
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn space(id: &str, role: &str, members: u32) -> SpaceInfo {
        serde_json::from_value(
            json!({ "id": id, "kind": "list", "role": role, "members": members }),
        )
        .unwrap()
    }

    fn list(id: &str, order: &str, more: &Value) -> Record {
        let mut fields = json!({ "name": id, "order": order, "inbox": true });
        for (k, v) in more.as_object().unwrap() {
            fields[k] = v.clone();
        }
        Record {
            id: id.into(),
            space_id: id.into(),
            payload: json!({ "type": "list", "fields": fields })
                .as_object()
                .cloned(),
        }
    }

    fn found(lists: &[Record], spaces: &[SpaceInfo]) -> Option<String> {
        inbox_id_of(lists, &ListOwners::of(spaces))
    }

    #[test]
    fn the_one_only_the_user_is_in_goes_before_the_others() {
        let none = json!({});
        let lists = [
            list("theirs", "a0", &none),
            list("shared", "a1", &none),
            list("new", "a2", &none),
            list("b", "a4", &none),
            list("a", "a3", &none),
        ];
        let theirs = || space("theirs", "editor", 2);
        let shared = || space("shared", "owner", 2);
        let own = [
            theirs(),
            shared(),
            space("a", "owner", 1),
            space("b", "owner", 1),
        ];
        assert_eq!(found(&lists, &own).as_deref(), Some("a"));
        // Not on the server yet: made here.
        assert_eq!(found(&lists[..3], &own[..2]).as_deref(), Some("new"));
        assert_eq!(found(&lists[..2], &own[..2]).as_deref(), Some("shared"));
        assert_eq!(found(&lists[..1], &own[..2]), None);
        // A live read-only link shares a list too.
        let mut linked = own.clone();
        linked[2].link = serde_json::from_value(json!(true)).unwrap();
        assert_eq!(found(&lists, &linked).as_deref(), Some("b"));
        // Nothing known (no server): the first by order.
        assert_eq!(found(&lists, &[]).as_deref(), Some("theirs"));
    }

    /// The personal space's entry, with the Inbox noted.
    fn me(inbox: Option<&str>) -> SpaceInfo {
        let mut me = space("me", "owner", 1);
        me.kind = SpaceKind::Personal;
        me.inbox = inbox.map(str::to_owned);
        me
    }

    #[test]
    fn the_one_noted_goes_before_all_marks() {
        let lists = [
            list("mine", "a5", &json!({ "inbox": false })),
            list("left", "a0", &json!({})),
            list("made", "a1", &json!({})),
        ];
        let mut spaces = vec![
            space("mine", "owner", 2),
            space("left", "owner", 1),
            me(None),
        ];
        assert_eq!(found(&lists, &spaces).as_deref(), Some("left"));
        spaces[2] = me(Some("mine"));
        assert_eq!(found(&lists, &spaces).as_deref(), Some("mine"));
        // Whatever the server says of it: whose it is, the sync settles.
        spaces[0].role = SpaceRole::Editor;
        assert_eq!(found(&lists, &spaces).as_deref(), Some("mine"));
        assert_eq!(found(&lists, &spaces[1..]).as_deref(), Some("mine"));
        // In the trash or not here: none, whatever is marked.
        let gone = json!({ "deletedAt": "2026-12-01T00:00:00Z" });
        let gone = [&[list("mine", "a5", &gone)], &lists[1..]].concat();
        assert_eq!(found(&gone, &spaces), None);
        assert_eq!(found(&lists[1..], &spaces), None);
        // None yet, or not known yet: only one made here since.
        for none in [NONE, UNSURE] {
            spaces[2] = me(Some(none));
            assert_eq!(found(&lists, &spaces).as_deref(), Some("made"));
            assert_eq!(found(&lists[..2], &spaces), None);
        }
    }

    #[test]
    fn another_than_the_one_named_is_one_only_the_user_was_in() {
        let left = [list("left", "a0", &json!({}))];
        let spaces = [space("left", "owner", 1), me(Some("mine"))];
        let another = |own: &[Value]| {
            let own: Vec<Obj> = (own.iter())
                .map(|p| p.as_object().cloned().unwrap())
                .collect();
            let owners = ListOwners::of(&spaces).unnamed(true);
            inbox_id_of(&left, &owners.with_personal("me", &own))
        };
        let owner = json!({ "type": "owner", "fields": { "list": "left", "user": "me" } });
        let key = |v: u32| json!({ "type": "key", "spaceId": "left", "version": v, "t": "0a" });
        assert_eq!(another(&[]), None);
        assert_eq!(another(&[owner.clone(), key(1)]).as_deref(), Some("left"));
        assert_eq!(another(&[owner, key(2)]), None, "others were in it");
    }

    #[test]
    fn a_space_that_is_no_list_is_never_it() {
        let lists = [list("a", "a0", &json!({}))];
        let mut a = space("a", "owner", 1);
        a.kind = SpaceKind::Profile;
        assert_eq!(found(&lists, &[a.clone()]), None);
        assert_eq!(found(&lists, &[a, me(Some(NONE))]), None);
    }

    #[test]
    fn one_others_were_in_goes_after_those_only_the_user_was_in() {
        let none = json!({});
        let lists = [
            list("left", "a0", &none),
            list("rekeyed", "a1", &none),
            list("own", "a5", &none),
        ];
        let mut spaces = ["left", "rekeyed", "own"].map(|id| space(id, "owner", 1));
        spaces[0].rekey = Some("2026-12-01T00:00:00.000Z".into());
        let key = |list: &str, version: u32, t: &str| {
            json!({ "type": "key", "spaceId": list, "version": version, "key": "k", "t": t })
                .as_object()
                .cloned()
                .unwrap()
        };
        let mut keys = vec![
            key("left", 1, "0c"),
            key("rekeyed", 1, "0b"),
            key("rekeyed", 2, "0d"),
            key("own", 1, "0e"),
        ];
        let with = |lists: &[Record], keys: &[Obj]| {
            inbox_id_of(lists, &ListOwners::of(&spaces).with_personal("me", keys))
        };
        assert_eq!(with(&lists, &keys).as_deref(), Some("own"));
        // None that only the user was in: the one they've had longest, whatever its order.
        keys.push(key("own", 2, "0f"));
        assert_eq!(with(&lists, &keys).as_deref(), Some("rekeyed"));
        keys.push(key("own", 1, "0a"));
        assert_eq!(with(&lists, &keys).as_deref(), Some("own"));
        assert_eq!(
            with(&lists[..1], &keys[..1]),
            None,
            "the others aren't here yet"
        );
    }

    #[test]
    fn whose_it_is_goes_by_the_accounts_own_records_first() {
        let lists = [list("a", "a0", &json!({})), list("b", "a1", &json!({}))];
        let spaces = [space("a", "owner", 1), space("b", "owner", 1)];
        let found = |spaces: &[SpaceInfo], own: &[Value]| {
            let own: Vec<Obj> = (own.iter())
                .map(|p| p.as_object().cloned().unwrap())
                .collect();
            inbox_id_of(&lists, &ListOwners::of(spaces).with_personal("me", &own))
        };
        let owner = |list: &str, more: &Value| {
            let mut p = json!({ "type": "owner", "fields": { "list": list, "user": "me" } });
            for (k, v) in more.as_object().unwrap() {
                p["fields"][k] = v.clone();
            }
            p
        };
        let invited = json!({ "type": "inviteTimes", "fields": { "list": "a", "user": "ben" } });
        assert_eq!(found(&spaces, &[]).as_deref(), Some("a"));
        assert_eq!(found(&spaces, &[invited]).as_deref(), Some("b"));
        for other in [json!({ "user": "ben" }), json!({ "next": "ben" })] {
            assert_eq!(found(&spaces, &[owner("a", &other)]).as_deref(), Some("b"));
        }
    }

    #[test]
    fn one_handed_to_the_user_is_not_found_by_its_mark() {
        let lists = [list("a", "a0", &json!({})), list("b", "a1", &json!({}))];
        let owner = |list: &str, ts: &Value| {
            let fields = json!({ "list": list, "user": "me" });
            json!({ "type": "owner", "fields": fields, "t": "0a", "ts": ts })
                .as_object()
                .cloned()
                .unwrap()
        };
        let own = [
            owner("a", &json!({ "user": "0b" })),
            owner("b", &json!({ "next": "0b" })),
        ];
        for (role, members) in [("owner", 1), ("owner", 2)] {
            let spaces = [space("a", role, members), space("b", role, members)];
            let found = |lists: &[Record]| {
                let owners = ListOwners::of(&spaces).with_personal("me", &own);
                inbox_id_of(lists, &owners)
            };
            assert_eq!(found(&lists).as_deref(), Some("b"));
            assert_eq!(found(&lists[..1]), None);
        }
    }

    #[test]
    fn a_shared_one_waits_for_the_records_of_the_lists_only_the_user_is_in() {
        let shared = list("shared", "a1", &json!({}));
        let other = list("work", "a2", &json!({ "inbox": false }));
        let spaces = [space("shared", "owner", 2), space("work", "owner", 1)];
        assert_eq!(found(std::slice::from_ref(&shared), &spaces), None);
        let mut sealed = other.clone();
        sealed.payload = None;
        assert_eq!(found(&[shared.clone(), sealed], &spaces), None);
        assert_eq!(found(&[shared, other], &spaces).as_deref(), Some("shared"));
    }

    #[test]
    fn one_in_the_trash_is_none_and_keeps_no_other_from_it() {
        let gone = list(
            "gone",
            "a0",
            &json!({ "deletedAt": "2026-12-01T00:00:00Z" }),
        );
        let shared = list("shared", "a1", &json!({}));
        let spaces = [space("gone", "owner", 1), space("shared", "owner", 3)];
        assert_eq!(found(std::slice::from_ref(&gone), &spaces), None);
        assert_eq!(found(&[gone, shared], &spaces).as_deref(), Some("shared"));
    }

    #[test]
    fn a_shared_one_is_it_only_while_the_settings_never_named_any() {
        let shared = [list("shared", "a1", &json!({}))];
        let spaces = [space("shared", "owner", 2), me(None)];
        assert_eq!(found(&shared, &spaces).as_deref(), Some("shared"));
        let another = ListOwners::of(&spaces).unnamed(true);
        assert_eq!(inbox_id_of(&shared, &another), None);
    }

    #[test]
    fn of_two_shared_ones_none_is_it_until_it_is_known_which_came_first() {
        let lists = [
            list("late", "a0", &json!({})),
            list("early", "a1", &json!({})),
        ];
        let spaces = [space("late", "owner", 2), space("early", "owner", 2)];
        assert_eq!(found(&lists, &spaces), None);
        assert_eq!(
            found(&lists[..1], &spaces),
            None,
            "the other isn't here yet"
        );
        assert_eq!(found(&lists[..1], &spaces[..1]).as_deref(), Some("late"));
    }

    #[test]
    fn an_area_is_never_it() {
        let area = list("a", "a0", &json!({ "kind": "area" }));
        let mut spaces = vec![space("a", "owner", 1)];
        assert_eq!(found(std::slice::from_ref(&area), &spaces), None);
        spaces.push(me(Some("a")));
        assert_eq!(found(&[area], &spaces), None);
    }
}
