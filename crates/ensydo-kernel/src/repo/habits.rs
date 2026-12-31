//! Port of the TS core's `repo/habits.ts`: habits (shared with a list's members or the
//! user's own), this user's parts of them (habitPrefs), their check-ins (one habitLog per user
//! and year) and the habit categories. The host's clock (`currentTime()`) is handed in as `now`
//! where the TS reads it. Tests: `sync/engine.test.ts`, `sync/trash-mark.test.ts` and
//! `routines-sync.test.ts` on the shim.

use indexmap::{IndexMap, IndexSet};
use serde_json::{Value, json};

use super::calendars::create_personal;
use super::gone::habit_here;
use super::items::{Copies, MAX_FORMER_IDS};
use super::write::{
    fresh, key_id_for, list_there, update_entries, update_fields, update_fields_typed,
};
use super::{Result, fail, fields_of, str_field, truthy, type_of};
use crate::habits::{HabitParts, resolve_habit};
use crate::ids::new_id;
use crate::js::{cmp_utf16, num_value, to_number};
use crate::keys::record_ids;
use crate::merge::{
    Obj, merge_entry, merge_payloads, payloads_equal, set_entry, set_fields, time_of,
};
use crate::moved::BROUGHT_AT;
use crate::routines::{Routine, Track, day_progress, goal_for, routine_of};
use crate::sync::engine::{RecordRef, Rescued, SyncEngine};
use crate::sync::shell::{Shell, ShellRandom};
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;
use ensydo_types::payload::PAYLOAD_SCHEMA;

/// `PREFS_KEYS`: this user's parts of a habit (habitPrefs).
const PREFS_KEYS: [&str; 4] = ["reminders", "order", "category", "archivedAt"];

/// `v ?? undefined`: a value given and not null.
fn given<'a>(o: &'a Obj, name: &str) -> Option<&'a Value> {
    o.get(name).filter(|v| !v.is_null())
}

/// `splitHabit`: the changes split into the habit's own and this user's (habitPrefs). A new
/// `often` or `kind` brings the `goal` older clients show along (unless one is given), from the
/// routine it makes with `current`'s (the habit payload's) other parts.
fn split_habit(changes: &Obj, current: Option<&Obj>) -> (Obj, Obj) {
    let mut changes = changes.clone();
    if (truthy(changes.get("often")) || truthy(changes.get("kind"))) && !truthy(changes.get("goal"))
    {
        let cf = current.map(fields_of);
        // How often it is now, so a switch of kind keeps it, written out along with the goal.
        let now = current
            .map(|p| routine_of(fields_of(p), Some(p)))
            .and_then(|r| r.get("often").cloned());
        let mut parts = Obj::new();
        let goal = cf
            .and_then(|f| given(f, "goal"))
            .cloned()
            .unwrap_or_else(|| json!({ "per": "day", "count": 1 }));
        parts.insert("goal".into(), goal);
        if let Some(kind) = given(&changes, "kind").or_else(|| cf.and_then(|f| given(f, "kind"))) {
            parts.insert("kind".into(), kind.clone());
        }
        if let Some(often) = given(&changes, "often").cloned().or(now) {
            parts.insert("often".into(), often);
        }
        let r = routine_of(&parts, None);
        let routine = Routine::from_json(&Value::Object(r.clone()));
        let often = given(&changes, "often")
            .cloned()
            .unwrap_or_else(|| r.get("often").cloned().unwrap_or(Value::Null));
        changes.insert("often".into(), often);
        changes.insert("goal".into(), goal_for(routine.kind, &routine.often));
    }
    let mut own = Obj::new();
    let mut mine = Obj::new();
    for (k, v) in changes {
        if PREFS_KEYS.contains(&k.as_str()) {
            mine.insert(k, v);
        } else {
            own.insert(k, v);
        }
    }
    (own, mine)
}

/// `habitRef`: a habit's record, where it is now ([`habit_here`]: write under the record's ID), and
/// its space's current key.
async fn habit_ref<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<(LocalRecord, String)> {
    let record = match engine.storage.get(id).await? {
        Some(record) => Some(record),
        None => engine.storage.get(&habit_here(engine, id).await?).await?,
    };
    let Some(record) = record.filter(|r| r.payload.as_ref().is_some_and(|p| type_of(p) == "habit"))
    else {
        return Err(fail(format!("No habit {id}")));
    };
    let key_id = engine
        .current_key_id(&record.space_id)
        .await?
        .unwrap_or_else(|| record.key_id.clone());
    Ok((record, key_id))
}

/// `logKey`: what a space's habit log IDs are keyed with: the user's ID key, or the list's, set
/// now where it has none.
async fn log_key<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    space_id: &str,
) -> Result<crate::rekey::ListKey> {
    engine
        .space_id_key(space_id, true)
        .await?
        .ok_or_else(|| fail(format!("No ID key for list {space_id}")))
}

/// `habitPrefsRecordId`
pub(super) async fn prefs_id<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    habit: &str,
) -> Result<String> {
    Ok(record_ids::habit_prefs(
        engine.id_key().await?.as_slice(),
        habit,
    )?)
}

/// A record of the personal space.
fn personal_ref<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: String,
) -> RecordRef {
    RecordRef {
        space_id: engine.personal_space().to_owned(),
        id,
        key_id: "master".into(),
    }
}

/// Changes as [`set_fields`] takes them.
fn pairs(changes: &Obj) -> Vec<(String, Option<Value>)> {
    changes
        .iter()
        .map(|(k, v)| (k.clone(), Some(v.clone())))
        .collect()
}

/// `setHabitPrefs`: writes this user's parts of a habit (its habitPrefs record, made when
/// missing).
async fn set_habit_prefs<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    habit: &str,
    changes: &Obj,
) -> Result<()> {
    if changes.is_empty() {
        return Ok(());
    }
    let id = prefs_id(engine, habit).await?;
    let next = engine.edit_clock();
    let list = pairs(changes);
    engine
        .write(&personal_ref(engine, id), |cur| match cur {
            Some(c) if type_of(c) == "habitPrefs" => Ok(set_fields(c, &list, &mut |p| next(p))?),
            _ => {
                // Written even at their defaults: they stand for newer values than a habit's
                // old ones.
                let mut fields = Obj::new();
                fields.insert("habit".into(), json!(habit));
                fields.extend(changes.clone());
                let mut p = Obj::new();
                p.insert("type".into(), json!("habitPrefs"));
                p.insert("schema".into(), json!(PAYLOAD_SCHEMA));
                p.insert("t".into(), json!(next("")));
                p.insert("fields".into(), Value::Object(fields));
                Ok(p)
            }
        })
        .await
}

/// `createHabit`: adds a habit: the user's own (personal space, `list_id` `None`), or in a
/// list, shared with its members (`mode`: whose check-ins count). Its order, reminders and
/// category go to the user's habitPrefs. Returns its ID.
///
/// # Errors
/// The engine's.
pub async fn create_habit<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    values: &Obj,
    list_id: Option<&str>,
) -> Result<String> {
    let (id, records) = habit_records(engine, values, list_id, None).await?;
    let refs: Vec<RecordRef> = records.iter().map(|(r, _)| r.clone()).collect();
    engine
        .write_many(
            &refs,
            |_, r| {
                let of = records.iter().find(|(x, _)| x.id == r.id);
                of.map(|(_, p)| p.clone())
                    .ok_or_else(|| fail(format!("No record {}", r.id)))
            },
            true,
        )
        .await?;
    Ok(id)
}

/// What a move makes a copy of.
struct Moved<'a> {
    /// The habit's payload.
    from: &'a Obj,
    /// The copy's `formerIds` in this user's own habitPrefs: what says that this user moved it
    /// (`rejoin_moved`).
    former: Value,
    /// Whether the people who joined it stay in: from one list to another, as Each of us.
    joined: bool,
}

/// What a moved habit keeps as it was, with the times it was written: a change another device made
/// before the move is older than the name the move took along only if it really was made earlier
/// (`merge_into_moved`), as with a task.
const KEPT_BY_MOVE: &[&str] = &[
    "name",
    "description",
    "icon",
    "color",
    "goal",
    "kind",
    "often",
    "amount",
    "who",
    "startDate",
    "createdBy",
];

/// What [`create_habit`] writes, or a move for its copy: the habit first, then this user's
/// habitPrefs. With its ID.
async fn habit_records<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    values: &Obj,
    list_id: Option<&str>,
    moved: Option<Moved<'_>>,
) -> Result<(String, [(RecordRef, Obj); 2])> {
    let id = new_id(&mut ShellRandom(&engine.shell));
    let t = engine.now();
    let (mut own, mine) = split_habit(values, None);
    own.shift_remove("mode");
    let me = engine.personal_space().to_owned();
    let space_id = list_id.map_or_else(|| me.clone(), str::to_owned);
    let mut fields = Obj::new();
    fields.insert("goal".into(), json!({ "per": "day", "count": 1 }));
    fields.extend(own);
    fields.insert(
        "createdBy".into(),
        given(values, "createdBy")
            .cloned()
            .unwrap_or_else(|| json!(me)),
    );
    if let Some(order) = values.get("order") {
        fields.insert("order".into(), order.clone());
    }
    let mut payload = Obj::new();
    payload.insert("type".into(), json!("habit"));
    payload.insert("schema".into(), json!(PAYLOAD_SCHEMA));
    payload.extend(fresh(&fields, &t, "habit"));
    if list_id.is_some() {
        // Always written, so a list's habit says so even to a client that doesn't know the
        // default.
        let mode = given(values, "mode")
            .cloned()
            .unwrap_or_else(|| json!("together"));
        if let Some(Value::Object(f)) = payload.get_mut("fields") {
            let each = mode.as_str() == Some("each");
            f.insert("mode".into(), mode);
            // Who makes an Each-of-us habit is in it.
            if each {
                let from = moved.as_ref().filter(|m| m.joined).map(|m| m.from);
                let mut joined = from
                    .and_then(|p| fields_of(p).get("joined")?.as_object())
                    .cloned()
                    .unwrap_or_default();
                joined.insert(me.clone(), json!({ "t": t, "fields": { "on": true } }));
                f.insert("joined".into(), Value::Object(joined));
            }
        }
    }
    if let Some(m) = &moved {
        keep_as_was(&mut payload, m.from);
    }
    let key_id = match list_id {
        Some(l) => key_id_for(engine, l).await?,
        None => "master".into(),
    };
    let prefs_id = prefs_id(engine, &id).await?;
    let mut pf = Obj::new();
    pf.insert("habit".into(), json!(id));
    pf.extend(mine);
    if let Some(m) = moved {
        pf.insert("formerIds".into(), m.former);
    }
    let mut prefs = Obj::new();
    prefs.insert("type".into(), json!("habitPrefs"));
    prefs.insert("schema".into(), json!(PAYLOAD_SCHEMA));
    prefs.extend(fresh(&pf, &t, "habitPrefs"));
    let habit = RecordRef {
        space_id,
        id: id.clone(),
        key_id,
    };
    let own = personal_ref(engine, prefs_id);
    Ok((id, [(habit, payload), (own, prefs)]))
}

/// Gives a moved habit's copy ([`KEPT_BY_MOVE`]) the values of the original, with their times.
fn keep_as_was(copy: &mut Obj, from: &Obj) {
    let mut fields = fields_of(copy).clone();
    let mut ts = Obj::new();
    for &name in KEPT_BY_MOVE {
        if let Some(value) = fields_of(from).get(name) {
            fields.insert(name.into(), value.clone());
            ts.insert(name.into(), Value::String(time_of(from, name)));
        }
    }
    // Of a value brought over by an earlier move: when it was written.
    if let Some(at) = fields_of(from).get(BROUGHT_AT) {
        fields.insert(BROUGHT_AT.into(), at.clone());
    }
    copy.insert("fields".into(), Value::Object(fields));
    copy.insert("ts".into(), Value::Object(ts));
}

/// `updateHabit`: changes a habit: its own parts for everyone; reminders, order, category and
/// archived for this user.
///
/// # Errors
/// The engine's.
pub async fn update_habit<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    changes: &Obj,
) -> Result<()> {
    change_habit(engine, id, changes, None).await
}

/// [`update_habit`] for a description typed over `was`: what came into it since stays.
///
/// # Errors
/// As [`update_habit`].
pub async fn update_habit_typed<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    changes: &Obj,
    was: &str,
) -> Result<()> {
    change_habit(engine, id, changes, Some(was)).await
}

async fn change_habit<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    changes: &Obj,
    was: Option<&str>,
) -> Result<()> {
    let id = &habit_here(engine, id).await?;
    let cur = if truthy(changes.get("often")) || truthy(changes.get("kind")) {
        engine.storage.get(id).await?
    } else {
        None
    };
    let current = cur
        .as_ref()
        .and_then(|r| r.payload.as_ref())
        .filter(|p| type_of(p) == "habit");
    let (own, mine) = split_habit(changes, current);
    if !own.is_empty() {
        match was {
            Some(was) => {
                update_fields_typed(engine, "habit", id, "description", own, was).await?;
            }
            None => update_fields(engine, "habit", id, own).await?,
        }
    }
    set_habit_prefs(engine, id, &mine).await
}

/// `yearOf`: the year a day's check-ins are logged under.
fn year_of(date: &str) -> Result<i64> {
    date.get(..4)
        .and_then(|y| y.parse::<i64>().ok())
        .ok_or_else(|| fail(format!("No year in {date}")))
}

/// `setCheckin`: sets a day's check-ins of a habit, the user's own: how much (`count`), or
/// `skipped`, and `for` whom (a member's user ID: done for them; null: oneself). They go to the
/// user's habitLog for the year, in the habit's space: nobody writes into someone else's.
///
/// # Errors
/// `No habit …`, `No ID key for list …`; the engine's.
pub async fn set_checkin<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    date: &str,
    change: &Obj,
) -> Result<()> {
    let (record, key_id) = habit_ref(engine, id).await?;
    let id = record.id.as_str();
    let user = engine.personal_space().to_owned();
    let year = year_of(date)?;
    let key = log_key(engine, &record.space_id).await?;
    let log_id = record_ids::habit_log(key.as_slice(), id, &user, year)?;
    let next = engine.edit_clock();
    let r = RecordRef {
        space_id: record.space_id.clone(),
        id: log_id,
        key_id,
    };
    let list = pairs(change);
    engine
        .write(&r, |cur| {
            let log = match cur {
                Some(c) if type_of(c) == "habitLog" => c.clone(),
                _ => {
                    let mut p = Obj::new();
                    p.insert("type".into(), json!("habitLog"));
                    p.insert("schema".into(), json!(PAYLOAD_SCHEMA));
                    let fields = json!({ "habit": id, "user": user, "year": year });
                    let fields = fields.as_object().cloned().unwrap_or_default();
                    p.extend(fresh(&fields, &next(""), "habitLog"));
                    p
                }
            };
            let mut days = fields_of(&log)
                .get("days")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            let entry = match days.get(date).and_then(Value::as_object) {
                Some(old) => set_entry(old, &list, &mut |p| next(p))?,
                // Every value stamped `t` (zeros too: they outvote older counts).
                None => {
                    let mut e = Obj::new();
                    e.insert("t".into(), json!(next("")));
                    e.insert("fields".into(), Value::Object(change.clone()));
                    e
                }
            };
            days.insert(date.to_owned(), Value::Object(entry));
            Ok(set_fields(
                &log,
                &[("days".into(), Some(Value::Object(days)))],
                &mut |p| next(p),
            )?)
        })
        .await
}

/// The id of the user's habitLog that holds `date`'s check-ins of habit `id`: the record
/// [`set_checkin`] writes, so a reader can read it again.
///
/// # Errors
/// As [`set_checkin`].
pub async fn checkin_log_id<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    date: &str,
) -> Result<String> {
    let (record, _) = habit_ref(engine, id).await?;
    let key = log_key(engine, &record.space_id).await?;
    Ok(record_ids::habit_log(
        key.as_slice(),
        &record.id,
        engine.personal_space(),
        year_of(date)?,
    )?)
}

/// `setHabitDay`: sets a day of the track the user sees (`habit`: the `ResolvedHabit` with
/// `id`, `listId`, `mode`, `byPerson` and `data`): a Together habit's count is everyone's, so
/// the user's own becomes what's left of it after the others' (never below 0).
///
/// # Errors
/// As [`set_checkin`].
pub async fn set_habit_day<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    habit: &Obj,
    date: &str,
    change: &Obj,
) -> Result<()> {
    let id = str_field(habit, "id").unwrap_or("");
    let here = habit_here(engine, id).await?;
    // Moved since `habit` was read: what the others did counts as it does where it is now.
    let now = if here == id {
        None
    } else {
        habit_of(engine, &here).await?
    };
    let (id, habit) = (here.as_str(), now.as_ref().unwrap_or(habit));
    let Some(count) = change.get("count").filter(|_| {
        truthy(habit.get("listId")) && habit.get("mode").and_then(Value::as_str) == Some("together")
    }) else {
        return set_checkin(engine, id, date, change).await;
    };
    let count_of = |v: Option<&Value>| {
        v.and_then(|d| d.get(date))
            .and_then(|d| d.get("count"))
            .filter(|c| !c.is_null())
            .map_or(0.0, |c| to_number(Some(c)))
    };
    let total = count_of(habit.get("data").and_then(|d| d.get("checkins")));
    let own = count_of(
        habit
            .get("byPerson")
            .and_then(|b| b.get(engine.personal_space())),
    );
    let left = to_number(Some(count)) - (total - own);
    // `Math.max(0, NaN)` is NaN.
    let left = if left.is_nan() { left } else { left.max(0.0) };
    let mut change = change.clone();
    change.insert("count".into(), num_value(left));
    set_checkin(engine, id, date, &change).await
}

/// `joinHabit`: joins an Each-of-us habit (or leaves it: the user's check-ins stay, for when
/// they're back). `on` as given; `now`: the host's time (ms).
///
/// # Errors
/// As [`update_entries`].
pub async fn join_habit<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    on: Value,
    now: f64,
) -> Result<()> {
    let mut change = Obj::new();
    change.insert("on".into(), on);
    let mut changes = IndexMap::new();
    changes.insert(engine.personal_space().to_owned(), change);
    let id = &habit_here(engine, id).await?;
    update_entries(engine, id, "joined", &changes, &|c| Some(c.clone()), now).await
}

/// `foldOldHabits`: moves what personal habits from before the habit split kept in the habit
/// record into the records that hold them since: check-ins into this user's habitLog per year
/// (merged with what the log has), and reminders, order, category and archived into habitPrefs
/// where they're newer than what's there. Writes nothing once done. True when it wrote
/// something. `records`: the local records, when the caller has them open already.
///
/// # Errors
/// The engine's.
pub async fn fold_old_habits<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    records: Option<&[LocalRecord]>,
) -> Result<bool> {
    let me = engine.personal_space().to_owned();
    let owned;
    let pool = match records {
        Some(r) => r,
        None => {
            owned = engine.storage.by_space(&me).await?;
            &owned
        }
    };
    let mut wrote = false;
    for r in pool {
        let Some(habit) = r
            .payload
            .as_ref()
            .filter(|p| r.space_id == me && type_of(p) == "habit")
        else {
            continue;
        };
        let id = r.id.as_str();
        let (_, key_id) = habit_ref(engine, id).await?;
        let f = fields_of(habit);
        let mut by_year: IndexMap<i64, Obj> = IndexMap::new();
        if let Some(Value::Object(checkins)) = f.get("checkins") {
            for (date, entry) in checkins {
                // A day without a year (the TS logs it under year NaN) stays where it is, unread,
                // rather than stop the fold of every other habit at each sync.
                let Ok(year) = year_of(date) else {
                    continue;
                };
                by_year
                    .entry(year)
                    .or_default()
                    .insert(date.clone(), entry.clone());
            }
        }
        for (year, days) in by_year {
            let log_id = record_ids::habit_log(engine.id_key().await?.as_slice(), id, &me, year)?;
            let cur = engine
                .personal_record(&log_id)
                .await?
                .and_then(|r| r.payload);
            let t = cur
                .as_ref()
                .and_then(|c| given(c, "t"))
                .or_else(|| habit.get("t"))
                .cloned()
                .unwrap_or(Value::Null);
            let mut old = Obj::new();
            old.insert("type".into(), json!("habitLog"));
            old.insert("schema".into(), json!(PAYLOAD_SCHEMA));
            old.insert("t".into(), t);
            old.insert(
                "fields".into(),
                json!({ "habit": id, "user": me, "year": year, "days": days }),
            );
            if let Some(cur) = &cur {
                let merged = if type_of(cur) == "habitLog" {
                    merge_payloads(cur, &old, None)?
                } else {
                    old.clone()
                };
                if payloads_equal(cur, &merged) {
                    continue;
                }
            }
            let r = RecordRef {
                space_id: me.clone(),
                id: log_id,
                key_id: key_id.clone(),
            };
            engine
                .write(&r, |now| match now {
                    Some(n) if type_of(n) == "habitLog" => Ok(merge_payloads(n, &old, None)?),
                    _ => Ok(old.clone()),
                })
                .await?;
            wrote = true;
        }
        let prefs = engine
            .personal_record(&prefs_id(engine, id).await?)
            .await?
            .and_then(|r| r.payload);
        let own = prefs.as_ref().filter(|p| type_of(p) == "habitPrefs");
        let mut changes = Obj::new();
        for name in PREFS_KEYS {
            let Some(v) = f.get(name) else {
                continue;
            };
            let newer = own.is_none_or(|o| {
                !fields_of(o).contains_key(name)
                    || cmp_utf16(&time_of(o, name), &time_of(habit, name)).is_lt()
            });
            if newer {
                changes.insert(name.into(), v.clone());
            }
        }
        if changes.is_empty() {
            continue;
        }
        set_habit_prefs(engine, id, &changes).await?;
        wrote = true;
    }
    Ok(wrote)
}

/// `habitOf`: a habit's records (the habit, this user's habitPrefs, its habitLogs), resolved for
/// this user as the TS's `ResolvedHabit`; `None` when there's no such habit.
///
/// # Errors
/// The engine's.
pub async fn habit_of<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<Option<Obj>> {
    let record = engine.storage.get(id).await?;
    let Some((record, payload)) = record.and_then(|r| {
        let p = r.payload.clone().filter(|p| type_of(p) == "habit")?;
        Some((r, p))
    }) else {
        return Ok(None);
    };
    let prefs = engine
        .personal_record(&prefs_id(engine, id).await?)
        .await?
        .and_then(|r| r.payload)
        .filter(|p| type_of(p) == "habitPrefs");
    // By index where the store has one: a check-in reads its habit's logs, not the whole space.
    let records = engine.storage.habit_logs(&record.space_id, id).await?;
    let logs: Vec<&Obj> = records
        .iter()
        .filter(|r| r.space_id == record.space_id)
        .filter_map(|r| r.payload.as_ref())
        .filter(|p| type_of(p) == "habitLog" && str_field(fields_of(p), "habit") == Some(id))
        .map(fields_of)
        .collect();
    let me = engine.personal_space();
    let parts = HabitParts {
        id,
        space_id: &record.space_id,
        list_id: (record.space_id != me).then_some(record.space_id.as_str()),
        fields: fields_of(&payload),
        stamps: Some(&payload),
        prefs: prefs.as_ref(),
        logs,
    };
    Ok(Some(resolve_habit(&parts, Some(me))))
}

/// A day's check-in of a resolved habit's track (`checkins[date]`).
fn day_of<'a>(days: Option<&'a Value>, date: &str) -> Option<&'a Value> {
    days.and_then(|d| d.get(date)).filter(|d| !d.is_null())
}

/// `checkInOnce`: checks in once more on `date`, up to the day's goal: what a reminder's Done
/// does. Returns whether it did (false: done or skipped already, or no such habit).
///
/// # Errors
/// The engine's.
pub async fn check_in_once<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    date: &str,
) -> Result<bool> {
    let id = &habit_here(engine, id).await?;
    let Some(h) = habit_of(engine, id).await? else {
        return Ok(false);
    };
    let data = h.get("data").cloned().unwrap_or(Value::Null);
    let day = day_of(data.get("checkins"), date);
    let routine = h.get("routine");
    // A reminder never logs a slip.
    if routine.and_then(|r| r.get("kind")).and_then(Value::as_str) == Some("avoid") {
        return Ok(false);
    }
    let count = |d: Option<&Value>| {
        d.and_then(|d| d.get("count"))
            .filter(|c| !c.is_null())
            .map_or(0.0, |c| to_number(Some(c)))
    };
    let need = day_progress(&Track::from_json(&data), date).need;
    if truthy(day.and_then(|d| d.get("skipped"))) || count(day) >= need {
        return Ok(false);
    }
    // Together: this user's own count goes up (the others' stay theirs), by one tap's step.
    let own = if truthy(h.get("listId")) {
        count(day_of(
            h.get("byPerson")
                .and_then(|b| b.get(engine.personal_space())),
            date,
        ))
    } else {
        count(day)
    };
    let step = to_number(
        routine
            .and_then(|r| r.get("amount"))
            .and_then(|a| a.get("step")),
    );
    let mut change = Obj::new();
    change.insert("count".into(), num_value(own + step));
    set_checkin(engine, id, date, &change).await?;
    Ok(true)
}

/// `moveHabit`: moves a habit into a list (`mode`: whose check-ins count there), to another, or
/// out of one into the personal space (`list_id` `None`). A copy plus a purge: a new habit in the
/// target space with its check-ins, the user's parts under the new ID. From the personal space,
/// the user's check-ins come along (as theirs); from one list to another, everyone's as they
/// were; out of a list, the track the user saw. `now`: the host's time (ms). Returns the new ID.
///
/// # Errors
/// `No habit …`; the engine's.
pub async fn move_habit<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    list_id: Option<&str>,
    mode: &str,
    now: f64,
) -> Result<String> {
    // Moved a moment ago, and asked for by who hadn't heard yet: it goes on from there.
    let id = &habit_here(engine, id).await?;
    // Read first: what a sync brings after that isn't in the copy, and goes there as a change made
    // meanwhile (`purge`).
    let from = engine.storage.get(id).await?;
    let Some(h) = habit_of(engine, id).await? else {
        return Err(fail(format!("No habit {id}")));
    };
    let me = engine.personal_space().to_owned();
    let space_id = list_id.map_or_else(|| me.clone(), str::to_owned);
    if str_field(&h, "spaceId") == Some(space_id.as_str()) {
        if list_id.is_none() || str_field(&h, "mode") == Some(mode) {
            return Ok(id.clone());
        }
        let mut changes = Obj::new();
        changes.insert("mode".into(), json!(mode));
        update_fields(engine, "habit", id, changes).await?;
        let joined = h.get("joined").and_then(Value::as_array);
        if mode == "each" && !joined.is_some_and(|all| all.contains(&json!(me))) {
            join_habit(engine, id, Value::Bool(true), now).await?;
        }
        return Ok(id.clone());
    }
    if let Some(l) = list_id {
        list_there(engine, l).await?;
    }
    let empty = Obj::new();
    let f = h.get("fields").and_then(Value::as_object).unwrap_or(&empty);
    let mut values = Obj::new();
    let mut put = |name: &str, v: Option<Value>| {
        if let Some(v) = v {
            values.insert(name.into(), v);
        }
    };
    put("order", h.get("order").cloned());
    put("reminders", h.get("reminders").cloned());
    // The user's own category, wherever it goes.
    put("category", h.get("category").cloned());
    put("archivedAt", h.get("archivedAt").cloned());
    // What other devices do to the old one meanwhile finds it here (`rejoin_moved`).
    put("formerIds", Some(former_with(f, id)));
    if list_id.is_some() {
        put("mode", Some(json!(mode)));
    }
    let from_list = truthy(h.get("listId"));
    let from_space = str_field(&h, "spaceId").unwrap_or("").to_owned();
    let logs = logs_of(engine, &from_space, id).await?;
    let prefs = prefs_id(engine, id).await?;
    let mine = engine.storage.get(&prefs).await?;
    let mine = mine.as_ref().and_then(|r| r.payload.as_ref());
    let moved_from = former_with(mine.map_or(&empty, fields_of), id);
    let moved = Moved {
        from: from
            .as_ref()
            .and_then(|r| r.payload.as_ref())
            .unwrap_or(&empty),
        former: moved_from,
        joined: from_list && list_id.is_some(),
    };
    let (copy, records) = habit_records(engine, &values, list_id, Some(moved)).await?;
    let days: Vec<&Obj> = logs.iter().filter_map(|r| r.payload.as_ref()).collect();
    let made = logs_for(engine, &days, &copy, list_id, from_list, &h).await?;
    let mut records: IndexMap<String, (RecordRef, Obj)> = records
        .into_iter()
        .map(|(r, p)| (r.id.clone(), (r, p)))
        .collect();
    records.extend(made);
    // Conditional, as a task's move: the days another device checked in meanwhile come back and go
    // to the copy. One this move didn't copy stays, and is brought over by the next sync.
    let copied: Vec<LocalRecord> = from.into_iter().chain(logs).collect();
    let mut originals: Vec<String> = copied.iter().map(|r| r.id.clone()).collect();
    originals.push(prefs);
    // All in one write, and noted: closing the app in the middle never leaves it in both places, or
    // a copy without its days (jWqldRVE).
    let mut copies = Copies::of_routine(records, originals, copied);
    copies.write(engine).await?;
    // Dropped meanwhile: the habit stays where it is, with no copy of it left.
    if let Some(l) = list_id
        && let Err(e) = list_there(engine, l).await
    {
        copies.undo(engine).await?;
        return Err(e);
    }
    copies.finish(engine).await?;
    engine.look_at_moves(std::slice::from_ref(&copy)).await?;
    Ok(copy)
}

/// Makes a kept routine (`k`) again, a new one, in list `list_id` or the user's own, as a move
/// would: with the user's settings for it, and the check-ins kept of it (`logs`, the payloads of its
/// habitLogs). `gone`: it isn't here any more, so what's still on its way to it goes to the new
/// one (`rejoin_moved`). Returns its ID.
pub(super) async fn restore_habit<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    k: &Rescued,
    logs: &[&Obj],
    list_id: Option<&str>,
    gone: bool,
) -> Result<String> {
    let me = engine.personal_space();
    let from_list = k.space_id != me;
    let prefs = engine
        .personal_record(&prefs_id(engine, &k.id).await?)
        .await?
        .and_then(|r| r.payload)
        .filter(|p| type_of(p) == "habitPrefs");
    let h = resolve_habit(
        &HabitParts {
            id: &k.id,
            space_id: &k.space_id,
            list_id: from_list.then_some(k.space_id.as_str()),
            fields: fields_of(&k.payload),
            stamps: Some(&k.payload),
            prefs: prefs.as_ref(),
            logs: logs.iter().map(|p| fields_of(p)).collect(),
        },
        Some(me),
    );
    let f = fields_of(&k.payload);
    let mut values = Obj::new();
    for name in ["order", "reminders", "category", "archivedAt"] {
        if let Some(v) = h.get(name) {
            values.insert(name.into(), v.clone());
        }
    }
    if list_id.is_some()
        && let Some(mode) = h.get("mode")
    {
        values.insert("mode".into(), mode.clone());
    }
    let mut former = json!([]);
    if gone {
        values.insert("formerIds".into(), former_with(f, &k.id));
        let empty = Obj::new();
        former = former_with(prefs.as_ref().map_or(&empty, fields_of), &k.id);
    }
    let moved = Moved {
        from: &k.payload,
        former,
        joined: from_list && list_id.is_some(),
    };
    let (id, records) = habit_records(engine, &values, list_id, Some(moved)).await?;
    let made = logs_for(engine, logs, &id, list_id, from_list, &h).await?;
    let records: IndexMap<String, (RecordRef, Obj)> = records
        .into_iter()
        .map(|(r, p)| (r.id.clone(), (r, p)))
        .chain(made)
        .collect();
    let refs: Vec<RecordRef> = records.values().map(|(r, _)| r.clone()).collect();
    // All at once: a restore cut off never leaves the routine without its check-ins.
    engine
        .write_many(
            &refs,
            |_, r| {
                let of = records.get(&r.id);
                of.map(|(_, p)| p.clone())
                    .ok_or_else(|| fail(format!("No record {}", r.id)))
            },
            true,
        )
        .await?;
    // Check-ins that are still here as records of their own follow with the next sync.
    engine.look_at_moves(std::slice::from_ref(&id)).await?;
    Ok(id)
}

/// A moved record's `formerIds`: those it had (`f`, its fields), and `id`, what it was until now.
fn former_with(f: &Obj, id: &str) -> Value {
    let mut former: Vec<Value> = f
        .get("formerIds")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    former.push(json!(id));
    Value::Array(former.split_off(former.len().saturating_sub(MAX_FORMER_IDS)))
}

/// A habit's habitLogs in its space.
pub(super) async fn logs_of<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    space_id: &str,
    habit: &str,
) -> Result<Vec<LocalRecord>> {
    let mut logs = engine.storage.habit_logs(space_id, habit).await?;
    logs.retain(|r| {
        r.space_id == space_id
            && r.payload.as_ref().is_some_and(|p| {
                type_of(p) == "habitLog" && str_field(fields_of(p), "habit") == Some(habit)
            })
    });
    Ok(logs)
}

/// The ID of a habit's log of one user and year in a space, and the key it's written under.
pub(crate) async fn log_ref<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    space_id: &str,
    habit: &str,
    user: &str,
    year: i64,
) -> Result<(String, String)> {
    let key = log_key(engine, space_id).await?;
    let id = record_ids::habit_log(key.as_slice(), habit, user, year)?;
    let key_id = if space_id == engine.personal_space() {
        "master".into()
    } else {
        key_id_for(engine, space_id).await?
    };
    Ok((id, key_id))
}

/// A habitLog with these `days`, as old as the newest of them.
pub(crate) fn log_payload(habit: &str, user: &str, year: i64, days: &Obj) -> Obj {
    let newest = days
        .values()
        .filter_map(Value::as_object)
        .flat_map(entry_times)
        .max_by(|a, b| cmp_utf16(a, b))
        .unwrap_or_default();
    let mut p = Obj::new();
    p.insert("type".into(), json!("habitLog"));
    p.insert("schema".into(), json!(PAYLOAD_SCHEMA));
    p.insert("t".into(), json!(newest));
    p.insert(
        "fields".into(),
        json!({ "habit": habit, "user": user, "year": year, "days": days }),
    );
    p
}

/// The times an entry and its values were written.
fn entry_times(e: &Obj) -> Vec<String> {
    let mut times: Vec<String> = fields_of(e).keys().map(|name| time_of(e, name)).collect();
    times.extend(str_field(e, "t").map(str::to_owned));
    times
}

/// The copies a move makes of a habit's logs, by ID: each day with the time it was written, so that
/// a check-in another device made meanwhile is newer than the day it was made on. From the personal
/// space, the user's, as theirs; from one list to another, everyone's as they were; out of a list,
/// the track the user saw: their own, or in Together everyone's added up.
async fn logs_for<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    from: &[&Obj],
    copy: &str,
    list_id: Option<&str>,
    from_list: bool,
    h: &Obj,
) -> Result<IndexMap<String, (RecordRef, Obj)>> {
    let me = engine.personal_space().to_owned();
    let leaves_list = from_list && list_id.is_none();
    let together = str_field(h, "mode") != Some("each");
    let mut by: IndexMap<(String, i64), Obj> = IndexMap::new();
    for p in from {
        let f = fields_of(p);
        let (Some(year), Some(days)) = (
            f.get("year").and_then(Value::as_i64),
            f.get("days").and_then(Value::as_object),
        ) else {
            continue;
        };
        let user = str_field(f, "user").unwrap_or("");
        if leaves_list && !together && user != me {
            continue;
        }
        let user = if from_list && !leaves_list { user } else { &me };
        let all = by.entry((user.to_owned(), year)).or_default();
        for (date, day) in days {
            let Value::Object(day) = day else {
                continue;
            };
            let next = match all.get(date).and_then(Value::as_object) {
                Some(there) if leaves_list => added_up(there, day),
                Some(there) => merge_entry(there, day)?,
                None => day.clone(),
            };
            all.insert(date.clone(), Value::Object(next));
        }
    }
    let mut logs = IndexMap::new();
    for ((user, year), mut days) in by {
        if days.is_empty() {
            continue;
        }
        if leaves_list {
            // Whom it was for only means something in a list.
            for day in days.values_mut() {
                for part in ["fields", "ts"] {
                    if let Some(Value::Object(o)) = day.get_mut(part) {
                        o.shift_remove("for");
                    }
                }
            }
        }
        let space_id = list_id.unwrap_or(&me);
        let (id, key_id) = log_ref(engine, space_id, copy, &user, year).await?;
        let r = RecordRef {
            space_id: space_id.to_owned(),
            id: id.clone(),
            key_id,
        };
        logs.insert(id, (r, log_payload(copy, &user, year, &days)));
    }
    Ok(logs)
}

/// Before a routine's move cut off is finished ([`super::items::finish_cut_moves`]): what this user
/// set for the old one since (order, category, reminders) goes to the copy, as its habitPrefs go
/// unconditionally. False, and nothing done, where one of the two was archived or taken out since:
/// seen twice, that may have been the one too many.
pub(super) async fn bring_prefs<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    old: &str,
    copy: &str,
) -> Result<bool> {
    let ids = [prefs_id(engine, old).await?, prefs_id(engine, copy).await?];
    let there = engine.storage.get_many(&ids).await?;
    let [was, now] = [0, 1].map(|i| there.get(i)?.as_ref()?.payload.as_ref());
    let archived = |p: Option<&Obj>| p.is_some_and(|p| truthy(fields_of(p).get("archivedAt")));
    if archived(was) != archived(now) {
        return Ok(false);
    }
    let (Some(was), Some(now)) = (was, now) else {
        return Ok(true);
    };
    let both = |now: &Obj| -> Result<Obj> {
        let mut both = merge_payloads(now, was, None)?;
        // Which routine it's for, and where that came from, stay the copy's.
        if let Some(Value::Object(f)) = both.get_mut("fields") {
            for name in ["habit", "formerIds"] {
                if let Some(v) = fields_of(now).get(name) {
                    f.insert(name.into(), v.clone());
                }
            }
        }
        Ok(both)
    };
    if both(now)? != *now {
        // As it is when it's written: another tab may have changed it since. (Gone since, this
        // fails, and the next start finds it so.)
        let [_, id] = &ids;
        engine
            .write(&personal_ref(engine, id.clone()), |now| {
                both(now.ok_or_else(|| fail(format!("No settings of habit {copy}")))?)
            })
            .await?;
    }
    Ok(true)
}

/// Two members' check-ins of one day as one (`sum_days`), as new as the newer one.
fn added_up(a: &Obj, b: &Obj) -> Obj {
    let count = |e: &Obj| to_number(fields_of(e).get("count").filter(|c| !c.is_null()));
    let of = |e: &Obj| {
        if fields_of(e).contains_key("count") {
            count(e)
        } else {
            0.0
        }
    };
    let skipped = [a, b].iter().any(|e| truthy(fields_of(e).get("skipped")));
    let mut times = entry_times(a);
    times.extend(entry_times(b));
    let t = times.into_iter().max_by(|a, b| cmp_utf16(a, b));
    let mut out = Obj::new();
    out.insert("t".into(), json!(t.unwrap_or_default()));
    out.insert(
        "fields".into(),
        json!({ "count": num_value(of(a) + of(b)), "skipped": skipped }),
    );
    out
}

/// `habitRecordsOf`: the records that go with these habits: their logs and this user's
/// habitPrefs, from `records` or else from storage.
///
/// # Errors
/// Storage failures.
pub async fn habit_records_of<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    ids: &[String],
    records: Option<&[LocalRecord]>,
) -> Result<Vec<String>> {
    let set: IndexSet<&str> = ids.iter().map(String::as_str).collect();
    let owned;
    let pool = match records {
        Some(r) => r,
        None => {
            owned = engine.storage.all().await?;
            &owned
        }
    };
    Ok(pool
        .iter()
        .filter(|r| {
            r.payload.as_ref().is_some_and(|p| {
                matches!(type_of(p), "habitLog" | "habitPrefs")
                    && str_field(fields_of(p), "habit").is_some_and(|h| set.contains(h))
            })
        })
        .map(|r| r.id.clone())
        .collect())
}

/// `createHabitCategory`: adds a habit category (a heading on the Habits page), in the personal
/// space. Returns its ID.
///
/// # Errors
/// The engine's.
pub async fn create_habit_category<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    values: &Obj,
) -> Result<String> {
    create_personal(engine, "habitCategory", json!({}), values).await
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::split_habit;
    use crate::js::stringify;
    use crate::merge::Obj;

    fn obj(v: Value) -> Obj {
        match v {
            Value::Object(o) => o,
            _ => panic!("not an object"),
        }
    }

    #[test]
    fn splits_this_users_parts_off() {
        let (own, mine) = split_habit(
            &obj(json!({ "name": "Run", "order": "a0", "reminders": [], "category": null })),
            None,
        );
        assert_eq!(Value::Object(own), json!({ "name": "Run" }));
        assert_eq!(
            Value::Object(mine),
            json!({ "order": "a0", "reminders": [], "category": null })
        );
    }

    #[test]
    fn a_new_often_brings_the_goal_older_clients_read() {
        let (own, _) = split_habit(
            &obj(json!({ "often": { "type": "times", "per": "week", "count": 3 } })),
            None,
        );
        assert_eq!(
            stringify(&Value::Object(own)),
            stringify(
                &json!({ "often": { "type": "times", "per": "week", "count": 3 }, "goal": { "per": "week", "count": 3 } })
            )
        );
        // A switch of kind keeps how often it is now.
        let current = obj(
            json!({ "type": "habit", "t": "1", "fields": { "goal": { "per": "week", "count": 2 } } }),
        );
        let (own, _) = split_habit(&obj(json!({ "kind": "avoid" })), Some(&current));
        assert_eq!(own["goal"], json!({ "per": "day", "count": 1 }));
        assert!(own.contains_key("often"));
    }
}
