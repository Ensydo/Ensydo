//! The tour (`apps/web` `lib/showcase.ts` `addShowcase`, `workspace/list-actions.svelte.ts`
//! `addShowcase` and `removeShowcase`): an area "Tour" with a list of that name holding the start
//! tasks, then a list per part of the app with sections and tasks that each show one feature, and
//! a saved filter; remembered in the synced `showcases` (Get started's tour step reads it), and
//! ended in one go (every list of it and its filter to the trash, with Undo).
//!
//! The copy is the web's (`showcase-content.ts`), kept in `tour.json` (the web's
//! `showcase.test.ts` checks the two say the same). This app is touch only: the touch wording and
//! the Quick add list, as the web makes it without a keyboard.

use std::collections::BTreeSet;
use std::sync::OnceLock;

use ensydo_kernel::dates::add_days;
use ensydo_kernel::habits::weekday_of;
use ensydo_kernel::js::cmp_utf16;
use ensydo_kernel::keys::record_ids;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::nesting::{AreaValues, create_area, ensure_personal_area};
use ensydo_kernel::order::order_between;
use ensydo_kernel::repo::comments::{CommentValues, create_comment};
use ensydo_kernel::repo::filters::create_filter;
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::repo::items::{create_item, new_checklist};
use ensydo_kernel::repo::lists::{create_list, create_section, update_list};
use ensydo_kernel::repo::settings::{settings_fields, settings_record_id, update_settings};
use ensydo_kernel::repo::write::update_fields;
use ensydo_kernel::sharing::set_placement;
use ensydo_kernel::view::ViewData;
use indexmap::IndexMap;
use serde_json::{Map, Value, json};

use super::{Back, Target, one};
use crate::features::sync::Engine;

/// The copy, by language (`showcaseContent`) and the touch wording over it (`showcaseTouch`).
fn copy() -> &'static Value {
    static COPY: OnceLock<Value> = OnceLock::new();
    COPY.get_or_init(|| serde_json::from_str(include_str!("tour.json")).unwrap_or(Value::Null))
}

/// The copy under `key` in `locale` (`de`, else English), the touch wording first.
fn text(locale: &str, key: &str) -> Option<&'static str> {
    let c = copy();
    let lang = if locale == "de" { "de" } else { "en" };
    c.pointer(&format!("/touch/{lang}/{}", key.replace('/', "~1")))
        .or_else(|| c.pointer(&format!("/text/{lang}/{}", key.replace('/', "~1"))))
        .and_then(Value::as_str)
}

/// What the tour takes from the screens: the day, the user, where its area and filter go.
#[derive(Debug, Clone)]
pub(super) struct Ahead {
    /// The local day the dates are relative to.
    pub today: String,
    /// The user comments are written as.
    pub author: String,
    /// The last order among the user's lists at the top (not the Inbox).
    pub last_list: Option<String>,
    /// Every list the view knows (records of tours gone for good are dropped).
    pub known: BTreeSet<String>,
}

impl Ahead {
    /// Read from the screens' view.
    pub(super) fn of(v: &ViewData, today: String, author: Option<String>) -> Self {
        let field = |id: &str, k: &str| {
            v.all_lists
                .get(id)
                .and_then(|l| l.fields.get(k))
                .and_then(Value::as_str)
                .map(str::to_owned)
        };
        let last_list = v
            .lists
            .iter()
            .filter(|id| v.inbox.as_deref() != Some(id.as_str()))
            .filter(|id| field(id, "parent").is_none())
            .filter_map(|id| field(id, "order"))
            .max_by(|a, b| cmp_utf16(a, b));
        Self {
            today,
            author: author.unwrap_or_default(),
            last_list,
            known: v.all_lists.keys().cloned().collect(),
        }
    }
}

/// What ending a tour trashes (`showcaseLists`): its area with every list in it when the area is
/// named like the project, else the project and the lists inside it. Only the live ones: a list
/// trashed or archived before stays as it is, on the end's Undo too.
#[must_use]
pub fn tour_lists(v: &ViewData, id: &str) -> Vec<String> {
    let live: BTreeSet<&str> = v.lists.iter().map(String::as_str).collect();
    let field = |id: &str, k: &str| {
        v.all_lists
            .get(id)
            .filter(|_| live.contains(id))
            .and_then(|l| l.fields.get(k))
            .and_then(Value::as_str)
            .map(str::to_owned)
    };
    if !live.contains(id) {
        return Vec::new();
    }
    let name = field(id, "name");
    let area = field(id, "parent")
        .filter(|p| field(p, "kind").as_deref() == Some("area") && field(p, "name") == name);
    let top = area.unwrap_or_else(|| id.to_owned());
    let mut out = vec![top.clone()];
    if top != id {
        out.push(id.to_owned());
    }
    let mut stack = vec![top];
    while let Some(p) = stack.pop() {
        for lid in &v.lists {
            if field(lid, "parent").as_deref() == Some(p.as_str()) && !out.contains(lid) {
                out.push(lid.clone());
                stack.push(lid.clone());
            }
        }
    }
    out
}

/// Whether list `id` is a tour's project (the synced `showcases` has it).
#[must_use]
pub fn is_tour(fields: Option<&Map<String, Value>>, id: &str) -> bool {
    fields
        .and_then(|f| f.get("showcases"))
        .and_then(Value::as_object)
        .is_some_and(|s| s.contains_key(id))
}

/// Writes as `addShowcase` does, in its order.
struct Maker<'a> {
    engine: &'a Engine,
    locale: String,
    now: f64,
    last: Option<String>,
    wrote: &'a mut Vec<String>,
}

type R<T> = Result<T, String>;

#[expect(clippy::needless_pass_by_value, reason = "used as `map_err(err)`")]
fn err(e: impl ToString) -> String {
    e.to_string()
}

impl Maker<'_> {
    fn t(&self, key: &str) -> R<String> {
        text(&self.locale, key)
            .map(str::to_owned)
            .ok_or_else(|| format!("No tour text {key}"))
    }

    fn next_order(&mut self) -> R<String> {
        let o = order_between(self.last.as_deref(), None).map_err(err)?;
        self.last = Some(o.clone());
        Ok(o)
    }

    fn iso(&self, ms: f64) -> R<String> {
        iso_string(ms).map_err(err)
    }

    async fn list(&mut self, key: &str, extra: Obj, order: String, area: &str) -> R<String> {
        let mut values = Obj::new();
        values.insert("name".into(), json!(self.t(key)?));
        values.insert("order".into(), json!(order));
        let id = create_list(self.engine, &values, None).await.map_err(err)?;
        let mut more = extra;
        more.insert("description".into(), json!(self.t(&format!("{key}.body"))?));
        update_list(self.engine, &id, more).await.map_err(err)?;
        set_placement(self.engine, &id, Some(area))
            .await
            .map_err(err)?;
        self.wrote.push(id.clone());
        // (and its placement: where the screens see it)
        let key = self.engine.id_key().await.map_err(err)?;
        self.wrote
            .push(record_ids::placement(key.as_slice(), &id).map_err(err)?);
        Ok(id)
    }

    async fn section(&mut self, list: &str, key: &str) -> R<String> {
        let mut values = Obj::new();
        values.insert("name".into(), json!(self.t(key)?));
        values.insert("order".into(), json!(self.next_order()?));
        let id = create_section(self.engine, list, &values, None)
            .await
            .map_err(err)?;
        self.wrote.push(id.clone());
        Ok(id)
    }

    /// A task whose title and description are the copy under `key`.
    async fn task(&mut self, list: &str, section: &str, key: &str, values: Value) -> R<String> {
        self.task_with_lines(list, section, key, values, 0, 0).await
    }

    /// [`Self::task`] with a checklist: the lines `<key>.cl1`… (the first `done` ticked), written
    /// with it.
    async fn task_with_lines(
        &mut self,
        list: &str,
        section: &str,
        key: &str,
        values: Value,
        lines: u8,
        done: u8,
    ) -> R<String> {
        let body = format!("{key}.body");
        let mut v = Obj::new();
        v.insert("title".into(), json!(self.t(key)?));
        v.insert(
            "body".into(),
            json!(text(&self.locale, &body).unwrap_or_default()),
        );
        v.insert("order".into(), json!(self.next_order()?));
        v.insert("section".into(), json!(section));
        if let Value::Object(more) = values {
            v.extend(more);
        }
        if lines > 0 {
            let checklist = new_checklist(&self.lines(key, lines, done)?, &self.engine.now());
            v.insert("checklist".into(), checklist);
        }
        let id = create_item(self.engine, list, &v, None)
            .await
            .map_err(err)?;
        self.wrote.push(id.clone());
        Ok(id)
    }

    /// A checklist's lines `<key>.cl1`… (the first `done` ticked), by their IDs.
    fn lines(&mut self, key: &str, count: u8, done: u8) -> R<IndexMap<String, Obj>> {
        let mut changes = IndexMap::new();
        let at = self.iso(self.now)?;
        for i in 1..=count {
            let mut line = Obj::new();
            line.insert("text".into(), json!(self.t(&format!("{key}.cl{i}"))?));
            line.insert(
                "done".into(),
                if i <= done { json!(at) } else { Value::Null },
            );
            line.insert("order".into(), json!(self.next_order()?));
            changes.insert(format!("{key}-{i}"), line);
        }
        Ok(changes)
    }
}

/// `addShowcase`, after "Personal" first when the user has no area yet: makes the tour and
/// remembers it in `showcases`. Returns the project's id; `wrote` gets every record written.
pub(super) async fn take(
    engine: &Engine,
    ahead: Ahead,
    (now, locale, personal): (i64, String, String),
    last_filter: Option<String>,
    wrote: &mut Vec<String>,
) -> R<String> {
    #[expect(clippy::cast_precision_loss, reason = "ms since 1970")]
    let now_ms = now as f64;
    // "Personal" first, if the user has no area yet: the tour's area doesn't take their lists.
    let personal = ensure_personal_area(engine, &personal, None)
        .await
        .map_err(err)?;
    let mut tops: Vec<String> = ahead.last_list.into_iter().collect();
    if let Some((id, order)) = personal {
        wrote.push(id);
        tops.push(order);
    }
    let last_list = tops.into_iter().max_by(|a, b| cmp_utf16(a, b));
    let mut m = Maker {
        engine,
        locale,
        now: now_ms,
        last: None,
        wrote,
    };
    let today = ahead.today;
    let nmon = (1 - weekday_of(&today).map_err(err)? + 7) % 7;
    let next_monday = i32::try_from(if nmon == 0 { 7 } else { nmon }).unwrap_or(7);
    let at = m.iso(now_ms)?;

    let area = create_area(
        engine,
        &AreaValues {
            name: m.t("project")?,
            order: order_between(last_list.as_deref(), None).map_err(err)?,
            icon: Some("lucide:sparkles".into()),
            color: Some("purple".into()),
        },
        None,
    )
    .await
    .map_err(err)?;
    m.wrote.push(area.clone());
    let mut child: Option<String> = None;
    let mut child_order = || -> R<String> {
        let o = order_between(child.as_deref(), None).map_err(err)?;
        child = Some(o.clone());
        Ok(o)
    };
    let looks = |icon: &str, color: &str| -> Obj {
        let mut o = Obj::new();
        o.insert("icon".into(), json!(icon));
        o.insert("color".into(), json!(color));
        o
    };

    let project = m
        .list(
            "project",
            looks("lucide:sparkles", "purple"),
            child_order()?,
            &area,
        )
        .await?;
    let start = m.section(&project, "sec.start").await?;
    m.task_with_lines(
        &project,
        &start,
        "welcome",
        json!({ "pinnedAt": at, "tags": ["tour"], "checklistMode": true }),
        3,
        1,
    )
    .await?;
    for key in ["where", "routines", "nested", "remove"] {
        m.task(&project, &start, key, json!({})).await?;
    }

    // Dates & reminders
    let dates = m
        .list(
            "list.dates",
            looks("lucide:calendar-clock", "blue"),
            child_order()?,
            &area,
        )
        .await?;
    let s = m.section(&dates, "sec.starts").await?;
    let d = |n: i32, time: Option<&str>| m_date(&today, n, time);
    m.task(
        &dates,
        &s,
        "today",
        json!({ "start": d(0, None), "tags": ["tour"] }),
    )
    .await?;
    m.task(
        &dates,
        &s,
        "tomorrow",
        json!({ "start": d(1, None), "tags": ["tour"] }),
    )
    .await?;
    m.task(&dates, &s, "soon", json!({ "start": d(3, None) }))
        .await?;
    m.task(
        &dates,
        &s,
        "timed",
        json!({ "start": d(2, Some("14:00")), "reminders": [-30] }),
    )
    .await?;
    m.task(
        &dates,
        &s,
        "overdue",
        json!({ "start": d(-1, None), "priority": 2 }),
    )
    .await?;
    let s = m.section(&dates, "sec.deadlines").await?;
    m.task(
        &dates,
        &s,
        "deadline",
        json!({
            "start": d(0, None),
            "deadline": d(7, None),
            "deadlineReminders": [-24 * 60 + 9 * 60],
            "priority": 3,
        }),
    )
    .await?;
    m.task(
        &dates,
        &s,
        "duration",
        json!({ "start": d(1, Some("10:00")), "duration": 90 }),
    )
    .await?;
    let s = m.section(&dates, "sec.repeats").await?;
    m.task(
        &dates,
        &s,
        "weekly",
        json!({
            "start": d(next_monday, None),
            "repeat": { "freq": "weekly", "interval": 1, "days": [1] },
        }),
    )
    .await?;
    m.task(
        &dates,
        &s,
        "limited",
        json!({
            "start": d(0, None),
            "repeat": { "freq": "daily", "interval": 1 },
            "repeatEnd": { "left": 5 },
        }),
    )
    .await?;
    m.task(
        &dates,
        &s,
        "afterdone",
        json!({
            "start": d(5, None),
            "repeat": { "freq": "weekly", "interval": 2, "from": "done" },
            "tags": ["home"],
        }),
    )
    .await?;
    let s = m.section(&dates, "sec.views").await?;
    m.task(
        &dates,
        &s,
        "evening",
        json!({ "start": d(0, None), "evening": true }),
    )
    .await?;
    m.task(&dates, &s, "someday", json!({ "someday": true }))
        .await?;
    m.task(&dates, &s, "anytime", json!({})).await?;

    // Calendar: three blocks tomorrow
    let calendar = m
        .list(
            "list.cal",
            looks("lucide:calendar-days", "teal"),
            child_order()?,
            &area,
        )
        .await?;
    let s = m.section(&calendar, "sec.cal").await?;
    for (key, time, minutes) in [
        ("cal1", "09:00", 30),
        ("cal2", "12:30", 60),
        ("cal3", "17:00", 45),
    ] {
        m.task(
            &calendar,
            &s,
            key,
            json!({ "start": d(1, Some(time)), "duration": minutes }),
        )
        .await?;
    }

    // Organising
    let organising = m
        .list(
            "list.organising",
            looks("lucide:tags", "green"),
            child_order()?,
            &area,
        )
        .await?;
    let s = m.section(&organising, "sec.tags").await?;
    m.task(
        &organising,
        &s,
        "tag1",
        json!({ "tags": ["tour", "home"], "priority": 1, "start": d(1, None) }),
    )
    .await?;
    m.task(
        &organising,
        &s,
        "tag2",
        json!({ "tags": ["tour", "work/meeting"], "priority": 3, "start": d(4, None) }),
    )
    .await?;
    m.task(
        &organising,
        &s,
        "tag3",
        json!({ "tags": ["tour", "work/meeting"], "priority": 2 }),
    )
    .await?;
    m.task(
        &organising,
        &s,
        "tag4",
        json!({ "tags": ["tour", "home"], "priority": 1, "start": d(8, None) }),
    )
    .await?;
    let s = m.section(&organising, "sec.subtasks").await?;
    let trip = m
        .task(
            &organising,
            &s,
            "subs",
            json!({ "tags": ["tour"], "start": d(6, None) }),
        )
        .await?;
    m.task(
        &organising,
        &s,
        "sub1",
        json!({ "parent": trip, "start": d(2, None) }),
    )
    .await?;
    m.task(&organising, &s, "sub2", json!({ "parent": trip }))
        .await?;
    m.task(
        &organising,
        &s,
        "sub3",
        json!({ "parent": trip, "completedAt": at }),
    )
    .await?;
    m.task_with_lines(
        &organising,
        &s,
        "checklist",
        json!({ "checklistMode": true, "tags": ["home"] }),
        4,
        1,
    )
    .await?;
    let s = m.section(&organising, "sec.states").await?;
    m.task(&organising, &s, "pinned", json!({ "pinnedAt": at }))
        .await?;
    let yesterday = m.iso(now_ms - 864e5)?;
    m.task(&organising, &s, "done", json!({ "completedAt": yesterday }))
        .await?;

    // Notes & comments
    let notes = m
        .list(
            "list.notes",
            looks("lucide:notebook-pen", "amber"),
            child_order()?,
            &area,
        )
        .await?;
    let s = m.section(&notes, "sec.writing").await?;
    m.task(&notes, &s, "markdown", json!({})).await?;
    m.task(
        &notes,
        &s,
        "note",
        json!({ "kind": "note", "tags": ["tour"] }),
    )
    .await?;
    m.task(&notes, &s, "attach", json!({})).await?;
    let s = m.section(&notes, "sec.together").await?;
    let talk = m
        .task(&notes, &s, "comments", json!({ "start": d(1, None) }))
        .await?;
    for (key, minutes) in [("comment.1", 90.0), ("comment.2", 5.0)] {
        let values = CommentValues {
            body: Some(json!(m.t(key)?)),
            author: Some(json!(ahead.author)),
            created_at: Some(m.iso(now_ms - minutes * 60_000.0)?),
            ..CommentValues::default()
        };
        let id = create_comment(engine, &talk, values, &at)
            .await
            .map_err(err)?;
        m.wrote.push(id);
    }
    m.task(&notes, &s, "share", json!({})).await?;

    // Board
    let mut board_looks = looks("lucide:kanban", "indigo");
    board_looks.insert("layout".into(), json!("board"));
    board_looks.insert(
        "view".into(),
        json!({ "group": "section", "sort": "manual", "dir": "asc" }),
    );
    let board = m
        .list("list.board", board_looks, child_order()?, &area)
        .await?;
    let ideas = m.section(&board, "sec.ideas").await?;
    let doing = m.section(&board, "sec.doing").await?;
    let finished = m.section(&board, "sec.finished").await?;
    m.task(&board, &ideas, "card1", json!({ "tags": ["tour"] }))
        .await?;
    m.task(&board, &ideas, "card2", json!({})).await?;
    m.task(
        &board,
        &doing,
        "card3",
        json!({ "start": d(2, None), "priority": 2 }),
    )
    .await?;
    m.task(&board, &finished, "card4", json!({ "completedAt": at }))
        .await?;

    // Quick add (touch: the web's list without a keyboard)
    let keys = m
        .list(
            "list.quick",
            looks("lucide:zap", "pink"),
            child_order()?,
            &area,
        )
        .await?;
    let s = m.section(&keys, "sec.quick").await?;
    m.task(
        &keys,
        &s,
        "quick1",
        json!({ "start": d(0, None), "tags": ["tour"] }),
    )
    .await?;
    m.task(&keys, &s, "quick2", json!({})).await?;
    m.task(&keys, &s, "quick3", json!({})).await?;

    let mut filter = Obj::new();
    filter.insert("name".into(), json!(m.t("filter")?));
    filter.insert("icon".into(), json!("lucide:flag"));
    filter.insert(
        "order".into(),
        json!(order_between(last_filter.as_deref(), None).map_err(err)?),
    );
    filter.insert(
        "rules".into(),
        json!({ "tags": ["tour"], "priorities": [3], "status": "open" }),
    );
    let filter = create_filter(engine, &filter).await.map_err(err)?;
    m.wrote.push(filter.clone());

    // Remembered (synced), so the project can end itself with its filter; Get started's step is
    // answered. Records of projects gone for good are dropped on the way.
    let fields = settings_fields(engine).await.map_err(err)?;
    let mut records: Map<String, Value> = fields
        .as_ref()
        .and_then(|f| f.get("showcases"))
        .and_then(Value::as_object)
        .map(|s| {
            s.iter()
                .filter(|(id, _)| ahead.known.contains(*id))
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect()
        })
        .unwrap_or_default();
    records.insert(project.clone(), json!({ "filter": filter }));
    let mut changes = Map::new();
    changes.insert("showcases".into(), Value::Object(records));
    update_settings(engine, &changes).await.map_err(err)?;
    m.wrote.push(settings_record_id(engine).await.map_err(err)?);
    Ok(project)
}

/// A start date `n` days from `today` (`{ date, time }`).
fn m_date(today: &str, n: i32, time: Option<&str>) -> Value {
    json!({ "date": add_days(today, f64::from(n)), "time": time })
}

/// `removeShowcase`: the tour's lists (`ids`, [`tour_lists`]) and its saved filter (the one
/// `showcases` names, when it's among the `live` ones) to the trash. Returns what its Undo
/// writes back.
pub(super) async fn end(
    engine: &Engine,
    project: &str,
    (ids, live): (Vec<String>, BTreeSet<String>),
    now: i64,
    wrote: &mut Vec<String>,
) -> R<Back> {
    #[expect(clippy::cast_precision_loss, reason = "ms since 1970")]
    let at = iso_string(now as f64).map_err(err)?;
    let fields = settings_fields(engine).await.map_err(err)?;
    if !is_tour(fields.as_ref(), project) {
        return Err(format!("{project} isn't a tour"));
    }
    let filter = fields
        .as_ref()
        .and_then(|f| f.get("showcases"))
        .and_then(|s| s.get(project))
        .and_then(|r| r.get("filter"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    let mut back = Back::new();
    for id in ids {
        update_list(engine, &id, one("deletedAt", json!(at)))
            .await
            .map_err(err)?;
        wrote.push(id.clone());
        back.push((Target::List(id), one("deletedAt", Value::Null)));
    }
    // A filter deleted on its own already stays so.
    if let Some(f) = filter.filter(|f| live.contains(f)) {
        update_fields(engine, "filter", &f, one("deletedAt", json!(at)))
            .await
            .map_err(err)?;
        wrote.push(f.clone());
        back.push((Target::Filter(f), one("deletedAt", Value::Null)));
    }
    Ok(back)
}
