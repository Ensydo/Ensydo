//! The worlds the cases start from, and one case: two devices each do something offline, then
//! everybody syncs.

use std::collections::BTreeSet;

use ensydo_kernel::repo::attachments::record_attachment;
use ensydo_kernel::repo::comments::{CommentValues, create_comment};
use ensydo_kernel::repo::drafts::{drafts, is_draft, restore_draft};
use ensydo_kernel::repo::habits::{create_habit, set_checkin};
use ensydo_kernel::repo::items::{create_item, trash_tree, update_item};
use ensydo_kernel::repo::lists::{create_list, create_section, delete_list};
use ensydo_kernel::repo::subtask_sections::align_subtask_sections;
use serde_json::{Value, json};

use super::actions::{Hand, Ids, Typed};
use super::check::{Piece, differences, drafted, pieces, records};
use super::world::{Engine, Mem, Moment, World, me, obj, reseed, run};

/// A world the cases start from.
pub struct Start {
    pub name: &'static str,
    moment: Moment,
    ids: Ids,
    /// The words that are there from the beginning.
    base: Vec<String>,
}

/// The worlds with a task.
pub const TASKS: &[&str] = &[
    "plain",
    "checklist",
    "lines",
    "repeat",
    "done",
    "trash",
    "note",
    "sub",
    "list-trash",
    "file",
];

/// The worlds with a routine.
pub const ROUTINES: &[&str] = &[
    "routine",
    "routine-list",
    "routine-trash",
    "routine-list-trash",
];

const BASE: &[&str] = &[
    "T0b",
    "U0b",
    "X0b",
    "nab",
    "nbb",
    "ncb",
    "c0b",
    "k1b",
    "k2b",
    "f0b",
    "Y0b",
    "R0b",
    "rdb",
    "2025-12-20",
    "L1",
    "L2",
    "S1",
    "S2",
];

/// Two devices and a third, all with the same: a list with a task in every state `name` says.
pub fn start(name: &'static str) -> Start {
    reseed(1);
    let world = World::new();
    let a = world.device(Mem::default());
    let (e, mut ids) = (&a, Ids::default());
    let list = |v: Value| run(create_list(e, &obj(v), None)).unwrap();
    ids.inbox = list(json!({ "name": "Inbox", "inbox": true, "order": "a0" }));
    ids.l1 = list(json!({ "name": "L1", "order": "a1" }));
    ids.l2 = list(json!({ "name": "L2", "order": "a2" }));
    let section = |v: Value| run(create_section(e, &ids.l1, &obj(v), None)).unwrap();
    (ids.s1, ids.s2) = (
        section(json!({ "name": "S1", "order": "a0" })),
        section(json!({ "name": "S2", "order": "a1" })),
    );
    let task = |list: &str, v: Value| run(create_item(e, list, &obj(v), None)).unwrap();
    let s1 = ids.s1.clone();
    ids.x = task(
        &ids.l1,
        json!({ "title": "X0b", "order": "a1", "section": s1, "kind": "task" }),
    );
    ids.y = task(
        &ids.l2,
        json!({ "title": "Y0b", "order": "a0", "kind": "task" }),
    );
    let mut t = json!({
        "title": "T0b", "order": "a2", "section": s1, "kind": "task",
        "body": "nab\nnbb\nncb",
    });
    let more = match name {
        "checklist" => json!({ "checklistMode": true, "checklist": {
            "k1": { "text": "k1b", "done": null, "order": "a0" },
            "k2": { "text": "k2b", "done": null, "order": "a1" },
        }}),
        // The same lines, still as text.
        "lines" => json!({ "body": "nab\nnbb\nncb\n\n- [ ] k1b\n- [ ] k2b" }),
        "repeat" => json!({
            "start": { "date": "2025-12-23", "time": null },
            "repeat": { "freq": "daily", "interval": 1 },
        }),
        "note" => json!({ "kind": "note" }),
        "sub" => json!({ "parent": ids.x }),
        "done" => json!({ "completedAt": "2025-12-23T14:00:00.000Z" }),
        _ => json!({}),
    };
    t.as_object_mut().unwrap().extend(obj(more));
    if let Some(lines) = t.get("checklist").and_then(Value::as_object).cloned() {
        let lines = lines.into_iter().map(|(id, v)| (id, obj(v))).collect();
        t["checklist"] = ensydo_kernel::repo::items::new_checklist(&lines, &e.now());
    }
    ids.t = task(&ids.l1, t);
    ids.u = task(
        &ids.l1,
        json!({ "title": "U0b", "order": "a0", "section": s1, "kind": "task", "parent": ids.t }),
    );
    let values = CommentValues {
        body: Some(json!("c0b")),
        author: Some(json!(me())),
        ..CommentValues::default()
    };
    run(create_comment(
        e,
        &ids.t,
        values,
        "2025-12-23T10:00:00.000Z",
    ))
    .unwrap();
    let now = world.tick();
    let (file, key) = (
        "f0000000-0000-4000-9000-00000000f11e",
        "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    );
    let (l1, t) = (&ids.l1, &ids.t);
    if name == "file" {
        let added = record_attachment(e, l1, t, file, "f0b", "text/plain", 5, key, None, &[], now);
        run(added).unwrap();
    }
    if name.starts_with("routine") {
        let often = json!({ "type": "every", "n": 1, "unit": "day", "from": "schedule" });
        let values = json!({
            "name": "R0b", "kind": "build", "often": often, "amount": null, "reminders": [],
            "description": "rdb", "order": "a0", "startDate": "2025-12-01",
        });
        let shared = name.starts_with("routine-list");
        ids.routine = run(create_habit(e, &obj(values), shared.then_some(l1.as_str()))).unwrap();
        run(set_checkin(
            e,
            &ids.routine,
            "2025-12-20",
            &obj(json!({ "count": 1 })),
        ))
        .unwrap();
        if name.ends_with("trash") {
            let gone = obj(json!({ "deletedAt": "2025-12-23T14:00:00.000Z" }));
            run(ensydo_kernel::repo::habits::update_habit(
                e,
                &ids.routine,
                &gone,
            ))
            .unwrap();
        }
    }
    let now = world.tick();
    match name {
        "trash" => drop(run(trash_tree(e, t, now)).unwrap()),
        "list-trash" => {
            run(trash_tree(e, t, now)).unwrap();
            run(delete_list(e, l1, now)).unwrap();
        }
        _ => run(update_item(e, &ids.x, obj(json!({ "priority": 1 })))).unwrap(),
    }
    sync(&world, e).unwrap();
    let (b, c) = (world.device(Mem::default()), world.device(Mem::default()));
    let all = [e, &b, &c];
    quiet(&world, &all).unwrap();
    assert_eq!(
        differences(&all),
        Vec::<String>::new(),
        "the start of {name}"
    );
    let here = pieces(&records(e));
    let base = BASE.iter().filter(|w| {
        let mut with = here.iter().filter(|p| p.text.contains(**w));
        with.any(|p| p.hidden.is_none())
    });
    Start {
        name,
        base: base.map(|w| (*w).to_owned()).collect(),
        moment: world.moment(&all),
        ids,
    }
}

/// A sync, and what the apps do after each. It's later than what was done before it: what a merge
/// writes has a newer time.
fn sync(world: &World, e: &Engine) -> Result<(), String> {
    world.tick();
    run(e.sync()).map_err(|e| e.to_string())?;
    let moved = run(align_subtask_sections(e, None)).map_err(|e| e.to_string())?;
    if moved > 0 {
        run(e.sync()).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Syncs one device after the other until nothing is written any more.
fn quiet(world: &World, devices: &[&Engine]) -> Result<bool, String> {
    for _ in 0..8 {
        let before = world.server.borrow().seq;
        for e in devices {
            sync(world, e)?;
        }
        if world.server.borrow().seq == before {
            return Ok(true);
        }
    }
    Ok(false)
}

/// In which order the two devices come online.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Order {
    /// The first, then the second.
    First,
    /// The second, then the first.
    Second,
    /// Both, and the first writes once more before it hears of the second.
    Again,
}

pub const ORDERS: [Order; 3] = [Order::First, Order::Second, Order::Again];

/// One case.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Case {
    pub start: &'static str,
    pub a: Vec<&'static str>,
    pub b: Vec<&'static str>,
    pub order: Order,
}

/// What's wrong after a case.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Wrong {
    /// `lost`, `twice`, `differ`, `error`, `unsettled` or `own`.
    pub what: &'static str,
    /// Which word (as what was typed: the action), and where it is instead.
    pub how: String,
}

/// Actions that make a second copy on purpose.
const COPIES: &[&str] = &["duplicate", "l-duplicate", "routine"];

/// Whether `step` takes away what `action` typed on the same device: on purpose, or as Undo.
fn takes(step: &str, action: &str) -> bool {
    let of = |some: &[&str]| some.contains(&action);
    match step {
        "undo" | "l-purge" | "r-purge" => true,
        "body-" => action == "body~",
        "body0" => action.starts_with("body") || of(&["line+", "line~"]),
        "line-" | "note" => of(&["line+", "line~"]),
        "comment-" => of(&["comment+", "comment~"]),
        "file-" => action == "file+",
        "s-delete" => of(&["s-name", "s-add"]),
        "purge" => !action.starts_with("s-") && !action.starts_with("l-"),
        _ => false,
    }
}

/// The words from the beginning that an action takes away on purpose; `all`: every action.
fn taken(action: &str, word: &str, all: &[&str], start: &str) -> bool {
    let as_text = start == "lines";
    let task = matches!(word.get(..1), Some("T" | "U" | "n" | "c" | "k" | "f"));
    match action {
        "body0" => word.starts_with('n') || (as_text && word.starts_with('k')),
        "body-" => word == "nbb",
        // The first one: which that is changes with their order.
        "line-" => word == "k1b" || (word == "k2b" && all.contains(&"line-move")),
        "s-delete" => word == "S1",
        "comment-" => word == "c0b",
        "file-" => word == "f0b",
        "purge" => task,
        "l-purge" => {
            let list = matches!(word, "X0b" | "L1" | "S1" | "S2");
            task || list || word.starts_with(['R', 'r', '2'])
        }
        "r-purge" => word.starts_with(['R', 'r', '2']),
        _ => false,
    }
}

/// Runs a case. None when an action has nothing to do there: another case has the rest.
pub fn case(from: &Start, case: &Case) -> Option<Vec<Wrong>> {
    reseed(2);
    let (world, devices) = World::at(&from.moment);
    let [a, b, c] = &devices[..] else {
        panic!("three devices");
    };
    let mut wrong = BTreeSet::new();
    let mut say = |what: &'static str, how: String| {
        wrong.insert(Wrong { what, how });
    };
    let mut typed: Vec<(Typed, &'static str)> = Vec::new();
    // Everything written, also what its device took away again.
    let mut written: Vec<(Typed, &'static str)> = Vec::new();
    let mut hands = [
        Hand::new(&world, a, &from.ids, 0),
        Hand::new(&world, b, &from.ids, 1),
    ];
    for (hand, script) in hands.iter_mut().zip([&case.a, &case.b]) {
        for step in script {
            // With a question mark: only where there's something to do.
            let (action, asked) = match step.strip_prefix('?') {
                Some(action) => (action, true),
                None => (*step, false),
            };
            if action == "sync" {
                if let Err(e) = sync(&world, hand.engine) {
                    say("error", format!("a sync in between: {e}"));
                }
                continue;
            }
            let before = hand.typed.len();
            match hand.act(action) {
                Ok(true) => {
                    let new = hand.typed[before..].iter().map(|t| (t.clone(), action));
                    written.extend(new.clone());
                    typed.extend(new);
                    // What this device took away again itself isn't looked for.
                    let here = pieces(&records(hand.engine));
                    let device = hand.device;
                    typed.retain(|(t, by)| {
                        let mut with = here.iter().filter(|p| p.text.contains(&t.word));
                        let gone = t.device == device && !with.any(|p| p.hidden.is_none());
                        if gone && !takes(action, by) {
                            say("own", format!("{action} took what {by} typed"));
                        }
                        !gone
                    });
                }
                Ok(false) if asked => {}
                Ok(false) => return None,
                Err(e) => say("error", format!("{action}: {e}")),
            }
        }
    }
    let mut go = || -> Result<bool, String> {
        let [first, second] = if case.order == Order::Second {
            [b, a]
        } else {
            [a, b]
        };
        sync(&world, first)?;
        if case.order == Order::Again {
            sync(&world, second)?;
            for (action, later) in [("body+", "later body+"), ("comment+", "later comment+")] {
                let before = hands[0].typed.len();
                if hands[0].act(action)? {
                    typed.extend(hands[0].typed[before..].iter().map(|t| (t.clone(), later)));
                }
            }
        }
        // Written before it heard of the other: so the other one goes on first.
        let next = if case.order == Order::Again {
            [first, second]
        } else {
            [second, first]
        };
        if !quiet(&world, &next)? {
            return Ok(false);
        }
        quiet(&world, &[c, a, b])
    };
    match go() {
        Ok(true) => {}
        Ok(false) => say("unsettled", String::new()),
        Err(e) => say("error", format!("sync: {e}")),
    }
    let d = world.device(Mem::default());
    if let Err(e) = sync(&world, &d) {
        say("error", format!("the last device: {e}"));
    }
    for how in differences(&[a, b, c, &d]) {
        say("differ", how);
    }
    let back = look(from, case, [&typed, &written], [a, b], &mut say);
    if !back.is_empty() {
        match restored(&world, from, &[a, b, c, &d]) {
            Ok(here) => {
                for (word, name) in back {
                    let mut with = here.iter().filter(|p| p.text.contains(&word));
                    if !with.any(|p| p.hidden.is_none()) {
                        say("lost", format!("{name}: a restored draft without it"));
                    }
                }
            }
            Err(e) => say("error", format!("restoring a draft: {e}")),
        }
        for how in differences(&[a, b, c, &d]) {
            say("differ", format!("{how}, the drafts restored"));
        }
    }
    Some(wrong.into_iter().collect())
}

/// Where a word is: `notes&line` in one task, `notes+line` in two, and whether both of those are
/// open in the same list.
fn places(shown: &[&&Piece]) -> String {
    let mut out = String::new();
    for (i, p) in shown.iter().enumerate() {
        if i > 0 {
            let same = shown[..i].iter().any(|o| o.record == p.record);
            out.push(if same { '&' } else { '+' });
        }
        out.push_str(p.place.split(' ').next().unwrap_or(""));
    }
    let beside =
        |p: &Piece, o: &Piece| p.record != o.record && p.list.is_some() && p.list == o.list;
    if shown.iter().any(|p| shown.iter().any(|o| beside(p, o))) {
        out.push_str(IN_ONE_LIST);
    }
    out
}

/// Said of two copies open in the same list.
pub const IN_ONE_LIST: &str = " in one list";

fn look(
    from: &Start,
    case: &Case,
    [typed, written]: [&[(Typed, &'static str)]; 2],
    [a, b]: [&Engine; 2],
    say: &mut impl FnMut(&'static str, String),
) -> Vec<(String, String)> {
    let steps = case.a.iter().chain(&case.b);
    let actions: Vec<&str> = steps.map(|s| s.trim_start_matches('?')).collect();
    let here = pieces(&records(a));
    let kept = [drafted(a), drafted(b)];
    let copies = actions
        .iter()
        .filter(|a| {
            COPIES.contains(a) || (from.name == "repeat" && matches!(**a, "complete" | "wontdo"))
        })
        .count();
    let to = |s: &[&str]| -> BTreeSet<String> {
        let moves = s
            .iter()
            .filter(|a| a.starts_with("move") || **a == "sub-move");
        moves
            .map(|a| a.replace("-under", "").replace("sub-", ""))
            .collect()
    };
    // Two devices that move a task to different lists: both have it.
    let (left, right) = (to(&case.a), to(&case.b));
    let apart = usize::from(!left.is_empty() && !right.is_empty() && left != right);
    let most = (1 + apart) << copies;
    let mut back = Vec::new();
    let mut count = |word: &str, name: &str, drafts: &[&String]| {
        let with: Vec<_> = here.iter().filter(|p| p.text.contains(word)).collect();
        let shown: Vec<_> = with.iter().filter(|p| p.hidden.is_none()).collect();
        let times: usize = here
            .iter()
            .filter(|p| p.hidden.is_none())
            .map(|p| p.text.matches(word).count())
            .sum();
        if times > most {
            say("twice", format!("{name}: {}", places(&shown)));
        }
        let drafted = drafts.iter().any(|d| d.contains(word));
        if times == 0 && drafted {
            back.push((word.to_owned(), name.to_owned()));
        }
        if times == 0 && !drafted {
            let why = with.iter().find_map(|p| p.hidden).unwrap_or("nowhere");
            say("lost", format!("{name}: {why}"));
        }
    };
    // The second line goes with the second time one device deletes the first.
    let twice = |s: &Vec<&str>| s.iter().filter(|s| **s == "line-").count() > 1;
    let second = twice(&case.a) || twice(&case.b);
    for word in &from.base {
        if second && word == "k2b" {
            continue;
        }
        if !actions.iter().any(|a| taken(a, word, &actions, from.name)) {
            count(word, word, &[&kept[0], &kept[1]]);
        }
    }
    for (t, action) in typed {
        // Where only the newest counts, another device's newer one replaces it: that one has to be
        // there. (The second device always writes after the first.)
        let mut newer = written.iter().skip_while(|(o, _)| o.word != t.word);
        if newer.any(|(o, _)| !t.slot.is_empty() && o.slot == t.slot && o.device != t.device) {
            continue;
        }
        let at = if from.base.contains(&t.word) {
            ""
        } else {
            *action
        };
        count(&t.word, &format!("typed by {at}"), &[&kept[t.device]]);
    }
    back
}

/// Every draft made a task again, and what's then everywhere.
fn restored(world: &World, from: &Start, devices: &[&Engine]) -> Result<Vec<Piece>, String> {
    for e in devices {
        let kept = run(e.rescued()).map_err(|e| e.to_string())?;
        for d in drafts(&kept, &records(e)) {
            // One may have come back with another.
            if run(is_draft(e, &d.id)).map_err(|e| e.to_string())? {
                let now = "2025-12-23T15:00:00.000Z";
                run(restore_draft(e, &d.id, &from.ids.inbox, now)).map_err(|e| e.to_string())?;
            }
        }
    }
    if !quiet(world, devices)? {
        return Err("doesn't settle".to_owned());
    }
    Ok(pieces(&records(devices[0])))
}

/// Runs a case and says what each device holds of the task in the end.
pub fn tell(from: &Start, case: &Case) -> Vec<String> {
    let (world, devices) = World::at(&from.moment);
    let mut out = Vec::new();
    let mut hands = Vec::new();
    for (i, script) in [&case.a, &case.b].into_iter().enumerate() {
        let mut h = Hand::new(&world, &devices[i], &from.ids, i);
        for s in script {
            let done = if *s == "sync" {
                sync(&world, h.engine).map(|()| true)
            } else {
                h.act(s)
            };
            out.push(format!("{i} {s}: {done:?}"));
        }
        hands.push(h);
    }
    let (mut order, again) = match case.order {
        Order::First => (vec![0, 1], false),
        Order::Second => (vec![1, 0], false),
        Order::Again => (vec![0, 1], true),
    };
    if again {
        for i in order.drain(..) {
            out.push(format!("{i} syncs: {:?}", sync(&world, &devices[i])));
        }
        for later in ["body+", "comment+"] {
            out.push(format!("0 later {later}: {:?}", hands[0].act(later)));
        }
        order = vec![0, 1];
    } else {
        // The first once, then the other one goes on first.
        let first = order[0];
        out.push(format!(
            "{first} syncs: {:?}",
            sync(&world, &devices[first])
        ));
        order.reverse();
    }
    for i in order.iter().chain(&order).chain(&[2, 0, 1, 2]) {
        out.push(format!("{i} syncs: {:?}", sync(&world, &devices[*i])));
    }
    let last = world.device(Mem::default());
    out.push(format!("last: {:?}", sync(&world, &last)));
    for (i, e) in devices.iter().chain([&last]).enumerate() {
        for r in records(e) {
            let p = r.payload.clone().unwrap_or_default();
            if matches!(
                p.get("type").and_then(Value::as_str),
                Some("item" | "comment")
            ) || r.pending.is_some()
            {
                let f = p.get("fields").map(Value::to_string);
                out.push(format!(
                    "{i}: dirty {} pending {} {f:?}",
                    r.dirty,
                    r.pending.is_some()
                ));
            }
        }
    }
    out
}
