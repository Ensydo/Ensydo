//! One record of both apps' stores as one: what a second move makes of the old app's record and
//! the native app's (`again.rs`). Pure, so that reading both again gives the same.
//!
//! The one the server saw later (the higher `seq`) stands for the server's version, the other
//! for the copy here, and they merge as a pull merges the two (`sync/engine/receive.rs`).

use ensydo_kernel::hlc::{HlcParts, format_hlc, parse_hlc};
use ensydo_kernel::js::stringify_fields;
use ensydo_kernel::late_lines::late_lines;
use ensydo_kernel::merge::{
    MergeError, Obj, Strategy, fields_merged_by, keep_moved_on, max_t, merge_payloads,
    payloads_equal,
};
use ensydo_kernel::moved::later_written;
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::sync::engine::{RESCUED_TYPES, Rescued};
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_types::protocol::MAX_PAYLOAD_BYTES;
use serde_json::{Map, Value};

use crate::{Result, failed};

/// What the joining goes by, the same for every record of a move.
#[derive(Clone, Copy)]
pub(super) struct Rules<'a> {
    /// Both stores counted `seq` on the same server data (`syncEpoch`): else they say nothing
    /// about which is newer, and no base is shared.
    pub same_epoch: bool,
    /// The native app's device ID, for a value the join itself sets.
    pub device: &'a str,
    /// When the move began (ms), for what is kept apart.
    pub now: f64,
}

/// What two versions of a record became.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct Joined {
    /// The record.
    pub record: LocalRecord,
    /// What was written on a side and isn't in it.
    pub apart: Vec<Rescued>,
    /// Two different records had this ID, and the one that isn't here is from this space.
    pub other_space: Option<String>,
}

impl Joined {
    const fn only(record: LocalRecord) -> Self {
        Self {
            record,
            apart: Vec::new(),
            other_space: None,
        }
    }
}

fn kind(p: &Obj) -> &str {
    p.get("type").and_then(Value::as_str).unwrap_or_default()
}

fn field<'p>(p: &'p Obj, name: &str) -> Option<&'p Value> {
    p.get("fields")?.get(name)
}

fn text<'p>(p: Option<&'p Obj>, name: &str) -> &'p str {
    p.and_then(|p| field(p, name))
        .and_then(Value::as_str)
        .unwrap_or_default()
}

/// The server has it as it is here.
const fn synced(r: &LocalRecord) -> bool {
    r.seq > 0 && !r.dirty
}

/// Both changed since the last move. `old` and `native` have the same ID.
///
/// # Errors
/// One of them can be kept nowhere, or they're different keys: the move must not go on.
pub(super) fn join(old: &LocalRecord, native: &LocalRecord, rules: Rules<'_>) -> Result<Joined> {
    let (Some(op), Some(np)) = (&old.payload, &native.payload) else {
        // One that was never read has nothing but the server's version, which waits in `pending`.
        let (known, other) = if native.payload.is_none() {
            (old, native)
        } else {
            (native, old)
        };
        return Ok(Joined::only(waiting(known.clone(), &[known, other])));
    };
    if kind(op) == "key" && kind(np) == "key" && op.get("key") != np.get("key") {
        // As a pull: the one that reached the server is the one in use.
        return match (synced(old), synced(native)) {
            (true, false) => Ok(Joined::only(old.clone())),
            (false, true) => Ok(Joined::only(native.clone())),
            _ => Err(failed("The two apps have different keys under one ID")),
        };
    }
    let (here, there) = in_order(old, native);
    if old.space_id != native.space_id || kind(op) != kind(np) {
        // Not one record: IDs are unique. The other goes only where the server has it too.
        let apart = if rules.same_epoch && synced(here) {
            Vec::new()
        } else {
            vec![rescued(here, rules)?]
        };
        return Ok(Joined {
            record: there.clone(),
            apart,
            other_space: Some(here.space_id.clone()),
        });
    }
    let behind = here.seq < there.seq || there.dirty;
    if kind(op) == "key" || (rules.same_epoch && synced(here) && behind) {
        // Nothing of its own: the other was made on the server's version of it or a later one.
        return Ok(Joined::only(waiting(there.clone(), &[here, there])));
    }
    merged(here, there, rules)
}

/// The one that takes the copy's part, then the one that takes the server's: by `seq`, then the
/// one with nothing to send first, then the native app's first.
fn in_order<'r>(
    old: &'r LocalRecord,
    native: &'r LocalRecord,
) -> (&'r LocalRecord, &'r LocalRecord) {
    if (old.seq, old.dirty) < (native.seq, native.dirty) {
        (old, native)
    } else {
        (native, old)
    }
}

fn merged(here: &LocalRecord, there: &LocalRecord, rules: Rules<'_>) -> Result<Joined> {
    let (Some(hp), Some(tp)) = (&here.payload, &there.payload) else {
        return Err(failed("A record to merge has no content"));
    };
    let shared = here.synced.as_ref().filter(|_| rules.same_epoch);
    let base = shared.cloned().or_else(|| no_base(hp));
    let bad = |e: MergeError| failed(e);
    let now = merge_payloads(hp, tp, base.as_ref()).map_err(bad)?;
    let now = later_written(now, hp, tp, &mut |_| {}).map_err(bad)?;
    let last = {
        let (h, t) = (max_t(hp).map_err(bad)?, max_t(tp).map_err(bad)?);
        if h > t { h } else { t }
    };
    let now = keep_moved_on(now, hp, tp, || clock_after(&last, rules)).map_err(bad)?;
    #[expect(
        clippy::cast_precision_loss,
        reason = "ms since 1970 fit an f64 exactly"
    )]
    let at = iso_string(parse_hlc(&last).map_or(0, |t| t.wall) as f64).map_err(failed)?;
    let now = late_lines(now, hp, tp, || Ok((at, clock_after(&last, rules)))).map_err(bad)?;

    let too_large = stringify_fields(&now).len() > MAX_PAYLOAD_BYTES;
    if too_large && RESCUED_TYPES.contains(&kind(hp)) && !payloads_equal(&now, tp) {
        return Ok(Joined {
            record: waiting(there.clone(), &[here, there]),
            apart: vec![rescued(here, rules)?],
            other_space: None,
        });
    }
    let mut apart = Vec::new();
    for side in [here, there] {
        if side.payload.as_ref().is_some_and(|p| lost(&now, p, shared)) {
            apart.push(rescued(side, rules)?);
        }
    }
    let dirty = there.dirty || !rules.same_epoch || !payloads_equal(&now, tp);
    let record = LocalRecord {
        payload: Some(now),
        dirty,
        rev: here.rev.max(there.rev).saturating_add(1),
        sent: Vec::new(),
        ..there.clone()
    };
    Ok(Joined {
        record: waiting(record, &[here, there]),
        apart,
        other_space: None,
    })
}

/// The base of two versions that have none in common: what both hold of a list of values stays
/// once, and all of it, and both texts stay. None where a version can be kept apart
/// ([`RESCUED_TYPES`]): the later text is the record's then, instead of both in one, which would
/// repeat every line they share.
fn no_base(p: &Obj) -> Option<Obj> {
    if RESCUED_TYPES.contains(&kind(p)) {
        return None;
    }
    let sets = fields_merged_by(kind(p), Strategy::Set).map(|f| (f, Value::Array(Vec::new())));
    let texts =
        fields_merged_by(kind(p), Strategy::Text).map(|f| (f, Value::String(String::new())));
    let fields: Map<String, Value> = sets.chain(texts).map(|(f, v)| (f.to_owned(), v)).collect();
    let mut base = Obj::new();
    base.insert("type".to_owned(), kind(p).into());
    base.insert("fields".to_owned(), Value::Object(fields));
    Some(base)
}

/// Whether a line someone wrote in a text on `side` (it isn't in the base) is nowhere in the
/// merged one: without a base the later text wins, and with one a clock that was far off can
/// make an unchanged text look newer than a changed one.
fn lost(merged: &Obj, side: &Obj, base: Option<&Obj>) -> bool {
    let mut texts = fields_merged_by(kind(side), Strategy::Text);
    texts.any(|f| {
        let now: Vec<&str> = text(Some(merged), f).split('\n').collect();
        let was: Vec<&str> = text(base, f).split('\n').collect();
        text(Some(side), f)
            .split('\n')
            .any(|l| !l.trim().is_empty() && !was.contains(&l) && !now.contains(&l))
    })
}

/// `r` as the app keeps what it can't have in its place.
fn rescued(r: &LocalRecord, rules: Rules<'_>) -> Result<Rescued> {
    let payload = r
        .payload
        .clone()
        .filter(|p| RESCUED_TYPES.contains(&kind(p)))
        .ok_or_else(|| failed("Two different records have one ID"))?;
    Ok(Rescued {
        id: r.id.clone(),
        space_id: r.space_id.clone(),
        key_id: r.key_id.clone(),
        payload,
        synced: r.synced.clone(),
        at: rules.now,
        context: None,
        partial: None,
        local: None,
        copies: None,
        restored: None,
    })
}

/// `record` with the latest server version that waits to be read on either side, if it's later
/// than what the record holds.
fn waiting(record: LocalRecord, sides: &[&LocalRecord]) -> LocalRecord {
    let own = record.pending.clone();
    let pending = sides
        .iter()
        .filter_map(|r| r.pending.as_ref())
        .filter(|p| p.space_id == record.space_id && p.seq > record.seq)
        .max_by_key(|p| p.seq)
        .cloned();
    LocalRecord {
        // (One of another space waits for its key: only the engine can tell what it is.)
        pending: pending.or_else(|| own.filter(|p| p.space_id != record.space_id)),
        ..record
    }
}

/// Times after `last`, for this move: the same ones each time it's joined.
fn clock_after(last: &str, rules: Rules<'_>) -> impl FnMut(&str) -> String + use<> {
    let mut at = parse_hlc(last).unwrap_or_else(|_| HlcParts {
        wall: 0,
        counter: 0,
        device: String::new(),
    });
    if !rules.device.is_empty() {
        rules.device.clone_into(&mut at.device);
    }
    move |_| {
        at.tick();
        format_hlc(&at)
    }
}
