//! Lists this user took out of the trash here while the server emptied it (KtONo5vH): the server
//! never takes a deleted list's ID again, so the list comes back as a new one, from this
//! device's copy.

use std::collections::BTreeSet;

use ensydo_types::protocol::{MAX_PAYLOAD_BYTES, PurgedRecord, SpaceInfo, SpaceRole};
use indexmap::IndexMap;
use serde_json::Value;

use super::backup::swap;
use super::{EngineError, Result, SyncEngine, space_key_id};
use crate::encoding::to_base64;
use crate::hlc::parse_hlc;
use crate::js::stringify;
use crate::keys::{list_id_key_for, moved_record_id, record_ids};
use crate::members::{ListOwner, list_owner};
use crate::merge::{Obj, merge_payloads, payloads_equal, set_fields};
use crate::repo::items::MAX_FORMER_IDS;
use crate::sync::shell::Shell;
use crate::sync::storage::{Abort, LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;
use crate::sync::trash_mark::{deleted_at_set_here, in_trash};

pub(super) fn type_of(p: &Obj) -> &str {
    p.get("type").and_then(Value::as_str).unwrap_or("")
}

pub(super) fn field<'p>(p: &'p Obj, name: &str) -> Option<&'p Value> {
    p.get("fields")?.get(name)
}

/// The field that says which tasks one was before: true whatever becomes of those, so it's never
/// renamed. (Else a task that comes back together with one it was before would name itself.)
const FORMER_IDS: &str = "formerIds";

/// A record with every ID that `ids` names replaced (`swap`), but for [`FORMER_IDS`].
pub(super) fn renamed(p: &Obj, ids: &IndexMap<String, String>) -> Obj {
    let Value::Object(mut now) = swap(&Value::Object(p.clone()), ids) else {
        return p.clone();
    };
    if let (Some(was), Some(Value::Object(fields))) = (field(p, FORMER_IDS), now.get_mut("fields"))
    {
        fields.insert(FORMER_IDS.into(), was.clone());
    }
    now
}

/// Notes on a task's copy which task it was, as a move does (`formerIds`): links to it go on
/// working, and changes kept of it elsewhere reach the copy (`rejoin_moved`).
pub(super) fn note_former(p: &mut Obj, id: &str) {
    if type_of(p) != "item" {
        return;
    }
    let mut noted = p.clone();
    let Some(Value::Object(fields)) = noted.get_mut("fields") else {
        return;
    };
    let mut former = match fields.get(FORMER_IDS) {
        Some(Value::Array(former)) => former.clone(),
        _ => Vec::new(),
    };
    if former.iter().any(|f| f == id) {
        return;
    }
    former.push(id.into());
    let former = former.split_off(former.len().saturating_sub(MAX_FORMER_IDS));
    fields.insert(FORMER_IDS.into(), former.into());
    // One as large as a record may be goes without.
    if stringify(&Value::Object(noted.clone())).len() <= MAX_PAYLOAD_BYTES {
        *p = noted;
    }
}

/// The ID a personal record goes on under once what it's about has the ID `ids` gives it: some
/// are made from that of the list, task or habit they're about. `None` for any other.
pub(super) fn id_about(
    p: &Obj,
    ids: &IndexMap<String, String>,
    id_key: &[u8],
) -> Result<Option<String>> {
    let k = id_key;
    let about = |name: &str| {
        field(p, name)
            .and_then(Value::as_str)
            .and_then(|x| ids.get(x))
    };
    let to = match type_of(p) {
        "placement" => about("list").map(|x| record_ids::placement(k, x)),
        "notify" => about("list").map(|x| record_ids::notify(k, x)),
        "listLayout" => about("list").map(|x| record_ids::list_layout(k, x)),
        "follow" => about("item").map(|x| record_ids::follow(k, x)),
        "read" => about("item").map(|x| record_ids::read(k, x)),
        "reminderSeen" => about("item").map(|x| record_ids::reminder_seen(k, x)),
        "habitPrefs" => about("habit").map(|x| record_ids::habit_prefs(k, x)),
        _ => None,
    };
    Ok(to.transpose()?)
}

/// The record `r` under the ID `id`, naming what `refs` names, merged into what's there (`cur`):
/// as it was here, by its own times, since the other device's may be there already, and the newer
/// one counts. `None` where that changes nothing.
pub(super) fn under_new_id<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    cur: Option<LocalRecord>,
    r: &LocalRecord,
    id: &str,
    refs: &IndexMap<String, String>,
) -> Result<Option<LocalRecord>> {
    let Some(p) = r.payload.as_ref().map(|p| renamed(p, refs)) else {
        return Ok(None);
    };
    let there = cur.unwrap_or_else(|| LocalRecord {
        id: id.to_owned(),
        payload: Some(p.clone()),
        seq: 0,
        rev: 0,
        synced: None,
        pending: None,
        sent: Vec::new(),
        ..r.clone()
    });
    let Some(was) = there.payload.as_ref() else {
        return Ok(None);
    };
    let merged = engine.later_written(merge_payloads(was, &p, None)?, was, &p)?;
    let new = there.rev == 0 || !payloads_equal(&merged, was);
    Ok(new.then(|| LocalRecord {
        payload: Some(merged),
        dirty: true,
        rev: there.rev + 1,
        sent: Vec::new(),
        ..there
    }))
}

/// `p` with every value that `refs` names replaced, each just after the value it had and before
/// any edit made of it since: what the user changed on another device, unsynced, wins. The time
/// is `now` where there's none just after.
pub(super) fn renamed_in_place(p: &Obj, refs: &IndexMap<String, String>, now: &str) -> Result<Obj> {
    let changes: Vec<(String, Option<Value>)> = p
        .get("fields")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter(|(k, _)| *k != FORMER_IDS)
        .map(|(k, v)| (k, v, swap(v, refs)))
        .filter(|(_, v, now)| now != *v)
        .map(|(k, _, now)| (k.clone(), Some(now)))
        .collect();
    let mut after = |t: &str| {
        let next = format!("{t}0");
        if parse_hlc(&next).is_ok() {
            next
        } else {
            now.to_owned()
        }
    };
    Ok(set_fields(p, &changes, &mut after)?)
}

/// Whether a list's own record was taken out of the trash here and the server doesn't know yet.
fn restored_here(r: &LocalRecord) -> bool {
    r.id == r.space_id
        && r.payload.as_ref().is_some_and(|p| type_of(p) == "list")
        && !in_trash(&r.id, &r.space_id, r.payload.as_ref())
        && deleted_at_set_here(r)
}

impl<St: StorageAdapter, T: Transport, Sh: Shell> SyncEngine<St, T, Sh> {
    /// The lists of `known` that the server deleted (it lists `spaces`) and that this user took
    /// out of the trash here: what becomes of them is settled with the pull's last page, which
    /// may still bring what another device did (brought back, given away, deleted for good).
    pub(crate) async fn restored_waiting(
        &self,
        known: &[String],
        spaces: &[SpaceInfo],
    ) -> Result<Vec<SpaceInfo>> {
        let mut waiting = Vec::new();
        for id in known
            .iter()
            .filter(|id| !spaces.iter().any(|s| s.id == **id))
        {
            let restored = self
                .storage
                .get(id)
                .await?
                .is_some_and(|r| restored_here(&r));
            if restored || self.copy_begun(id).await? {
                waiting.extend(self.spaces().await?.into_iter().filter(|s| s.id == *id));
            }
        }
        Ok(waiting)
    }

    /// Whether the list was copied to a new one here ([`Self::bring_back_restored`]) that the
    /// server never had: the app may have ended before the copy had its key, without which
    /// nothing in it is ever pushed.
    async fn copy_begun(&self, id: &str) -> Result<bool> {
        let new = record_ids::restored_list(self.id_key().await?.as_slice(), id)?;
        let copy = self.storage.get(&new).await?;
        Ok(copy.is_some_and(|r| r.seq == 0))
    }

    /// Before a list the server deleted is dropped here (`gone`): one of the user's own that
    /// they took out of the trash on this device, unsynced, is copied to a new list with
    /// everything in it. Any other stays as it is, for the drop: one deleted while this device
    /// knew it as not restored, someone else's, one handed over.
    ///
    /// The new list's ID and those of what's in it are worked out from the old ones, so two
    /// devices that both restored it make one list: the second one's copy merges into what the
    /// first brought back, with what was changed on either. One that was brought back and given
    /// away since (`spaces`: those the server says the user is in), or deleted for good since
    /// (`purged`: its key is), isn't made again: the drop keeps what was changed here.
    pub(crate) async fn bring_back_restored(
        &self,
        gone: &[String],
        spaces: &[SpaceInfo],
        purged: &[PurgedRecord],
    ) -> Result<()> {
        for id in gone {
            // Copied already, and broken off after that: it goes on here, also when the old list
            // was put back in the trash meanwhile. The copy is a list of its own by then.
            let begun = self.copy_begun(id).await?;
            let list = self.storage.get(id).await?.filter(restored_here);
            if list.is_none() && !begun {
                continue;
            }
            let id_key = self.id_key().await?;
            let new = record_ids::restored_list(id_key.as_slice(), id)?;
            let key = record_ids::key(id_key.as_slice(), &new, 1)?;
            let owns = self
                .spaces()
                .await?
                .iter()
                .any(|s| s.id == *id && s.role == SpaceRole::Owner);
            let role = spaces.iter().find(|s| s.id == new).map(|s| s.role);
            if !owns
                || role.is_some_and(|r| r != SpaceRole::Owner)
                || purged.iter().any(|p| p.id == key)
            {
                continue;
            }
            // Handed over by another of the user's devices since: the old one, or the new one
            // (`next`: being handed over, and the user isn't in it any more).
            let me = self.personal_space();
            let mine = |o: Option<ListOwner>, given: bool| {
                o.is_none_or(|o| o.user == me && !(given && o.next.is_some()))
            };
            if !mine(list_owner(self, id).await?, false)
                || !mine(list_owner(self, &new).await?, role.is_none())
            {
                continue;
            }
            if let Some(list) = list.filter(|_| !begun) {
                self.copy_to_new_list(&list, &new).await?;
            }
            self.own_copy(&new).await?;
            // Records whose IDs are made with the list's ID key (habit logs).
            let now = self.storage.by_space(&new).await?;
            self.rekey(&now).await?;
            self.shell.warn(&format!(
                "list {id} was restored here and deleted on the server: back as {new}"
            ));
        }
        Ok(())
    }

    /// Copies a list and what's in it to the list `new`, in one transaction, merged into what
    /// another device put there. Not who was in it: it comes back unshared. Nor a task that's in
    /// another list by now (moved out on another device). The user's own records that name the
    /// old list or what's in it name the new one: where it's placed, its notification level,
    /// its view type, saved filters, settings, marks on its tasks, reminders of its habits, and the lists in it
    /// if it's an area.
    async fn copy_to_new_list(&self, list: &LocalRecord, new: &str) -> Result<()> {
        let old = list.space_id.as_str();
        let id_key = self.id_key().await?;
        let list_key = to_base64(list_id_key_for(id_key.as_slice(), new)?.as_slice());
        let key_id = space_key_id(new, 1);
        let writable = self.may_write().await?;
        let all = self.storage.all().await?;

        // Every ID in it and its copy's, the list's first.
        let mut ids = IndexMap::from([(old.to_owned(), new.to_owned())]);
        let mut moved_out: BTreeSet<&str> = BTreeSet::new();
        for r in &all {
            let former = r.payload.as_ref().and_then(|p| field(p, "formerIds"));
            if r.space_id != old
                && r.space_id != new
                && let Some(Value::Array(former)) = former
            {
                moved_out.extend(former.iter().filter_map(Value::as_str));
            }
        }
        for r in &all {
            let Some(p) = &r.payload else { continue };
            let kind = type_of(p);
            // Its comments went along; one written here since stays for the drop, which keeps it.
            let task = field(p, "item").and_then(Value::as_str);
            let left = moved_out.contains(r.id.as_str())
                || (kind == "comment" && task.is_some_and(|t| moved_out.contains(t)));
            if r.space_id == old && r.id != old && kind != "member" && !left {
                ids.insert(r.id.clone(), moved_record_id(&r.id, new)?);
            }
        }
        // What values may name: these, and the list and its habits as settings do.
        let mut refs = ids.clone();
        refs.insert(format!("list:{old}"), format!("list:{new}"));
        for r in all
            .iter()
            .filter(|r| r.payload.as_ref().is_some_and(|p| type_of(p) == "habit"))
        {
            if let Some(to) = ids.get(&r.id) {
                refs.insert(format!("habit:{}", r.id), format!("habit:{to}"));
            }
        }
        // The records outside that may name them, by the ID each goes on under.
        let mut names: IndexMap<String, &LocalRecord> = IndexMap::new();
        for r in &all {
            let Some(p) = &r.payload else { continue };
            let kind = type_of(p);
            let own = r.space_id == self.personal_space()
                && matches!(
                    kind,
                    "placement"
                        | "notify"
                        | "listLayout"
                        | "filter"
                        | "settings"
                        | "follow"
                        | "read"
                        | "reminderSeen"
                        | "habitPrefs"
                );
            let other = r.id == r.space_id && r.id != old && kind == "list";
            if !(own || other && writable.can(&r.space_id)) || renamed(p, &refs) == *p {
                continue;
            }
            let to = id_about(p, &ids, id_key.as_slice())?;
            names.insert(to.unwrap_or_else(|| r.id.clone()), r);
        }

        // One another device put there that can't be read yet: what was changed here stays with
        // the old record, for the drop to keep.
        let unread: BTreeSet<&str> = all
            .iter()
            .filter(|r| r.payload.is_none())
            .map(|r| r.id.as_str())
            .collect();
        ids.retain(|from, to| from == old || !unread.contains(to.as_str()));

        // Each record before its copy.
        let order: Vec<String> = ids
            .iter()
            .flat_map(|(from, to)| [from.clone(), to.clone()])
            .chain(names.keys().cloned())
            .collect();
        let now = self.now();
        let mut copy: Option<LocalRecord> = None;
        let mut failed: Option<EngineError> = None;
        let done = self
            .storage
            .modify(&order, &mut |cur, id| {
                if ids.contains_key(id) {
                    copy = cur.filter(|c| c.space_id == old);
                    // The copy has its changes now: nothing for Drafts. (The list's own record
                    // goes on saying it was restored, should this break off.)
                    return Ok(copy.clone().filter(|c| c.id != old).map(|c| LocalRecord {
                        dirty: false,
                        rev: c.rev + 1,
                        ..c
                    }));
                }
                let Some(r) = names.get(id) else {
                    let made = copy.take().map(|c| {
                        let mut payload = c.payload.as_ref().map(|p| renamed(p, &ids));
                        if let Some(p) = &mut payload {
                            note_former(p, &c.id);
                            // An ID key as a list made here has: the old one is known to
                            // whoever was in the list.
                            if c.id == old
                                && let Some(Value::Object(fields)) = p.get_mut("fields")
                            {
                                fields.insert("idKey".into(), list_key.clone().into());
                            }
                        }
                        LocalRecord {
                            id: id.to_owned(),
                            space_id: new.to_owned(),
                            key_id: key_id.clone(),
                            payload,
                            seq: 0,
                            dirty: true,
                            rev: 1,
                            // Both devices' changes merge as they would have in the old list.
                            synced: c.synced.as_ref().map(|s| renamed(s, &ids)),
                            pending: None,
                            sent: Vec::new(),
                        }
                    });
                    let (Some(there), Some(made)) = (&cur, &made) else {
                        return Ok(made);
                    };
                    let (Some(a), Some(b)) = (&there.payload, &made.payload) else {
                        return Ok(None);
                    };
                    let merged = merge_payloads(a, b, made.synced.as_ref())
                        .map_err(EngineError::from)
                        .and_then(|merged| self.later_written(merged, a, b))
                        .map_err(|e| {
                            failed = Some(e);
                            Abort
                        })?;
                    return Ok((!payloads_equal(&merged, a)).then(|| LocalRecord {
                        payload: Some(merged),
                        dirty: true,
                        rev: there.rev + 1,
                        sent: Vec::new(),
                        ..there.clone()
                    }));
                };
                let done = if r.id != id {
                    under_new_id(self, cur, r, id, &refs)
                } else {
                    let Some(c) = cur else { return Ok(None) };
                    let Some(p) = &c.payload else { return Ok(None) };
                    renamed_in_place(p, &refs, &now).map(|payload| {
                        Some(LocalRecord {
                            payload: Some(payload),
                            dirty: true,
                            rev: c.rev + 1,
                            ..c
                        })
                    })
                };
                done.map_err(|e| {
                    failed = Some(e);
                    Abort
                })
            })
            .await;
        if let Some(e) = failed {
            return Err(e);
        }
        done?;
        self.save_clock().await
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_rename_leaves_alone_which_tasks_one_was() {
        let ids: IndexMap<String, String> = [("old".to_owned(), "new".to_owned())].into();
        let p = json!({
            "type": "item",
            "fields": { "parent": "old", "formerIds": ["older", "old"] },
            "hlc": {},
        });
        let p = p.as_object().expect("an object").clone();
        let to = json!({ "parent": "new", "formerIds": ["older", "old"] });
        assert_eq!(renamed(&p, &ids).get("fields"), Some(&to));
        let in_place = renamed_in_place(&p, &ids, "0000000000001:0:a").expect("renamed");
        assert_eq!(in_place.get("fields"), Some(&to));
    }
}
