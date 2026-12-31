//! Port of the TS core's `repo/subtask-sections.ts`: subtasks into their parent's section,
//! once (3sjHeZGe). It only touches section values written before [`SUBTASK_SECTIONS_SINCE`],
//! and stamps what it writes just after the value it replaces, so a section set since wins on
//! every device and running it again changes nothing more. Tests:
//! `repo/subtask-sections.test.ts` on the shim.

use crate::sorted::CollectSorted as _;
use std::collections::{BTreeMap, BTreeSet};

use indexmap::IndexMap;
use serde_json::Value;

use super::{Result, fail, fields_of, str_field, truthy, type_of};
use crate::hlc::{HlcParts, format_hlc, parse_hlc};
use crate::js::cmp_utf16;
use crate::merge::{Obj, set_fields, time_of};
use crate::sync::engine::{RecordRef, SyncEngine};
use crate::sync::shell::Shell;
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;
use crate::task_tree::{TreeTask, subtasks_of};
use ensydo_types::protocol::SpaceRole;

/// `SUBTASK_SECTIONS_SINCE`: `Date.parse('2026-11-17T02:00:00Z')`. Section values written before
/// this were never shown on a subtask (the app put it under its parent).
pub const SUBTASK_SECTIONS_SINCE: u64 = 1_794_880_800_000;

/// `hlcAt`: the HLC prefix of a wall time; timestamps before it sort before this string.
fn hlc_at(ms: u64) -> String {
    format_hlc(&HlcParts {
        wall: ms,
        counter: 0,
        device: String::new(),
    })
}

/// `justAfter`: just after `previous` (or the very first time, for a value never set), from
/// `device`: newer than the value it replaces, older than any edit since.
pub(super) fn just_after(previous: &str, device: &str) -> Result<String> {
    if previous.is_empty() {
        return Ok(format_hlc(&HlcParts {
            wall: 1,
            counter: 0,
            device: device.to_owned(),
        }));
    }
    let p = parse_hlc(previous).map_err(|e| fail(e.to_string()))?;
    Ok(if p.counter >= 36u64.pow(3) - 1 {
        format_hlc(&HlcParts {
            wall: p.wall + 1,
            counter: 0,
            device: device.to_owned(),
        })
    } else {
        format_hlc(&HlcParts {
            wall: p.wall,
            counter: p.counter + 1,
            device: device.to_owned(),
        })
    })
}

/// `Stored`: a task as the walk reads it.
struct Stored<'r> {
    record: &'r LocalRecord,
    payload: &'r Obj,
}

impl Stored<'_> {
    fn fields(&self) -> &Obj {
        fields_of(self.payload)
    }
    /// Open: neither completed nor in the trash.
    fn open(&self) -> bool {
        !truthy(self.fields().get("completedAt")) && !self.deleted()
    }
    /// `raw`: its own section.
    fn raw(&self) -> Option<&str> {
        str_field(self.fields(), "section")
    }
}

impl TreeTask for Stored<'_> {
    fn id(&self) -> &str {
        &self.record.id
    }
    fn list_id(&self) -> &str {
        &self.record.space_id
    }
    fn parent(&self) -> Option<&str> {
        str_field(self.fields(), "parent")
    }
    fn deleted(&self) -> bool {
        truthy(self.fields().get("deletedAt"))
    }
}

/// What the walk reads and writes.
struct Walk<'a, 'r> {
    kids: &'a IndexMap<String, Vec<&'a Stored<'r>>>,
    known: &'a BTreeMap<String, BTreeSet<String>>,
    before: &'a str,
    changes: IndexMap<String, Option<String>>,
}

impl<'r> Walk<'_, 'r> {
    /// `keyOf`: a section of the task's list that exists, else none.
    fn key_of(&self, t: &Stored<'r>, section: Option<&str>) -> Option<String> {
        section
            .filter(|s| {
                !s.is_empty() && self.known.get(t.list_id()).is_some_and(|k| k.contains(*s))
            })
            .map(str::to_owned)
    }

    /// `walk`: top down from `t`, with the section it ends up in; `moved`: it was moved along
    /// from that section.
    fn walk(&mut self, t: &Stored<'r>, section: Option<&str>, moved: Option<&Option<String>>) {
        let Some(kids) = self.kids.get(t.id()) else {
            return;
        };
        for k in kids {
            let own = k.raw();
            // `undefined`: left as it is.
            let mut to: Option<Option<&str>> = None;
            if k.open()
                && t.open()
                && (moved.is_some_and(|from| self.key_of(k, own) == *from)
                    || (cmp_utf16(&time_of(k.payload, "section"), self.before).is_lt()
                        && self.key_of(k, own) != self.key_of(t, section)))
            {
                to = Some(section);
            }
            match to {
                Some(to) if to != own => {
                    self.changes
                        .insert(k.id().to_owned(), to.map(str::to_owned));
                    let from = self.key_of(k, own);
                    self.walk(k, to, Some(&from));
                }
                _ => self.walk(k, own, None),
            }
        }
    }
}

/// `alignSubtaskSections`: gives open subtasks of open tasks their parent's section where it
/// differs and their own was set before [`SUBTASK_SECTIONS_SINCE`] (with what's under them that
/// was with them), only in lists this user may write. `records`: all of them, else read from
/// storage. Returns how many it changed.
///
/// # Errors
/// `No item …` for a task gone meanwhile; the engine's.
pub async fn align_subtask_sections<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    records: Option<&[LocalRecord]>,
) -> Result<usize> {
    let owned;
    let records = match records {
        Some(r) => r,
        None => {
            owned = engine.storage.all().await?;
            &owned
        }
    };
    let before = hlc_at(SUBTASK_SECTIONS_SINCE);
    let roles: BTreeMap<String, SpaceRole> = engine
        .spaces()
        .await?
        .into_iter()
        .map(|s| (s.id, s.role))
        .collect_map();
    let mut known: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    let mut tasks: IndexMap<String, Stored<'_>> = IndexMap::new();
    for r in records {
        let Some(p) = r.payload.as_ref() else {
            continue;
        };
        if type_of(p) == "section" && !truthy(fields_of(p).get("deletedAt")) {
            known
                .entry(r.space_id.clone())
                .or_default()
                .insert(r.id.clone());
        }
        if type_of(p) != "item" || roles.get(&r.space_id) == Some(&SpaceRole::Viewer) {
            continue;
        }
        tasks.insert(
            r.id.clone(),
            Stored {
                record: r,
                payload: p,
            },
        );
    }
    let kids = subtasks_of(&tasks);
    if kids.is_empty() {
        return Ok(0);
    }
    let mut walk = Walk {
        kids: &kids,
        known: &known,
        before: &before,
        changes: IndexMap::new(),
    };
    let under: BTreeSet<&str> = kids.values().flatten().map(|k| k.id()).collect_set();
    for t in tasks.values() {
        if !under.contains(t.id()) && !t.deleted() {
            walk.walk(t, t.raw(), None);
        }
    }
    let changes = walk.changes;
    if changes.is_empty() {
        return Ok(0);
    }
    let device = parse_hlc(&engine.now())
        .map_err(|e| fail(e.to_string()))?
        .device;
    let mut refs = Vec::with_capacity(changes.len());
    for id in changes.keys() {
        let Some(r) = tasks.get(id) else {
            return Err(fail(format!("No item {id}")));
        };
        let key_id = engine
            .current_key_id(&r.record.space_id)
            .await?
            .unwrap_or_else(|| r.record.key_id.clone());
        refs.push(RecordRef {
            space_id: r.record.space_id.clone(),
            id: id.clone(),
            key_id,
        });
    }
    engine
        .write_many(
            &refs,
            |cur, r| {
                let Some(cur) = cur.filter(|c| type_of(c) == "item") else {
                    return Err(fail(format!("No item {}", r.id)));
                };
                let read = tasks.get(&r.id).map(|t| time_of(t.payload, "section"));
                // Changed since it was read (an edit, a pull): left for the next run.
                if read.as_deref() != Some(time_of(cur, "section").as_str()) {
                    return Ok(cur.clone());
                }
                let to = changes
                    .get(&r.id)
                    .cloned()
                    .flatten()
                    .map_or(Value::Null, Value::String);
                let mut failed = None;
                let out = set_fields(cur, &[("section".to_owned(), Some(to))], &mut |previous| {
                    just_after(previous, &device).unwrap_or_else(|e| {
                        failed = Some(e);
                        String::new()
                    })
                })?;
                match failed {
                    Some(e) => Err(e),
                    None => Ok(out),
                }
            },
            // Nobody moved them (and every device does it): not in their history.
            false,
        )
        .await?;
    Ok(changes.len())
}

#[cfg(test)]
mod tests {
    use super::{SUBTASK_SECTIONS_SINCE, hlc_at, just_after};
    use crate::hlc::{HlcParts, format_hlc, parse_hlc};

    #[test]
    fn just_after_is_newer_than_the_value_and_older_than_any_edit_since() {
        assert_eq!(
            just_after("", "d").unwrap(),
            format_hlc(&HlcParts {
                wall: 1,
                counter: 0,
                device: "d".into()
            })
        );
        let prev = format_hlc(&HlcParts {
            wall: 5,
            counter: 7,
            device: "x".into(),
        });
        let next = just_after(&prev, "d").unwrap();
        assert_eq!(
            parse_hlc(&next).unwrap(),
            HlcParts {
                wall: 5,
                counter: 8,
                device: "d".into()
            }
        );
        let full = format_hlc(&HlcParts {
            wall: 5,
            counter: 36u64.pow(3) - 1,
            device: "x".into(),
        });
        assert_eq!(
            parse_hlc(&just_after(&full, "d").unwrap()).unwrap(),
            HlcParts {
                wall: 6,
                counter: 0,
                device: "d".into()
            }
        );
        assert!(just_after("not a time", "d").is_err());
    }

    #[test]
    fn the_cutoff_sorts_between_before_and_after() {
        let at = hlc_at(SUBTASK_SECTIONS_SINCE);
        let older = format_hlc(&HlcParts {
            wall: SUBTASK_SECTIONS_SINCE - 1,
            counter: 9,
            device: "z".into(),
        });
        let newer = format_hlc(&HlcParts {
            wall: SUBTASK_SECTIONS_SINCE,
            counter: 0,
            device: "a".into(),
        });
        assert!(older < at && at < newer);
    }
}
