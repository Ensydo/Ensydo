//! The second generator: whole apps (the core with its screens, [`Phone`]) of two people (three
//! in every third seed) with two devices each, on their own lists and shared ones, through the
//! events the apps send. Tasks are added, edited, completed (repeating ones too), commented on,
//! trashed, restored, deleted for good and moved between lists; lists are shared, left, handed
//! over, made read-only and taken back, each with its key change, and trashed, restored and
//! deleted for good; devices go offline, their clocks are off by up to an hour, the app is
//! killed in the middle of something, requests fail, get lost or arrive twice, and the user
//! edits while a sync runs. Then everyone syncs until nothing changes, and
//! - all devices of a person, and a fresh sign-in, hold the same; so do the members of a list;
//! - nothing a device showed as done is missing. What each action changed is read from the
//!   device's store before and after it, so it's what the user saw, whatever the action was.
//!
//! [`Run::wide`] is the hard case of the same: three devices each, offline for long at a time, the
//! app killed three times as often, and more moves and lists trashed and deleted for good.
//!
//! What may be missing: a change that hadn't left the device when its user lost the right to
//! write in the list, and one to a task somebody else deleted for good. A change to a task
//! somebody else moved out of the user's reach may be kept on the device instead (`rescued`).
//!
//! A move cut off between its copies and the removal of the originals is finished at the next
//! start, or leaves the task in both lists when what happened since forbids it (mpSMH99I): twice
//! is fine then, gone is not.
//!
//! A list deleted for good takes what's in it along: its tasks as any device showed them there
//! then, but none that had been moved out of it. A task moved out on a device the server hadn't
//! heard from yet stays, as that device had it: what others wrote to the original since went
//! with the list, and nobody has it any more.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_core::Event;
use ensydo_core::features::batch::Event as Batch;
use ensydo_core::features::checklist::Event as Checklist;
use ensydo_core::features::comments::Event as Comments;
use ensydo_core::features::history::Event as History;
use ensydo_core::features::lists::Event as Lists;
use ensydo_core::features::sharing::{Event as Sharing, Outcome, Role, SharingOp};
use ensydo_core::features::sync::{Call, Event as Sync};
use ensydo_core::screens::{Event as Screens, Language, ScreenKey};
use ensydo_kernel::merge::{Obj, time_of};
use ensydo_kernel::sync::engine::RecordRef;
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};
use zeroize::Zeroizing;

use super::Rng;
use super::common::{Account, Clock, Fault, Phone, Server, replay_randomness, task};

/// The fields of a task whose values are followed (last write wins).
const FIELDS: [&str; 5] = ["title", "start", "completedAt", "deletedAt", "priority"];

/// A value one action gave something.
#[derive(Debug, Clone)]
struct Edit {
    value: Value,
    /// Its time (HLC).
    stamp: String,
    /// What it was written over, as this device showed it.
    seen: Option<Value>,
    phone: usize,
    space: String,
    /// It left the device.
    pushed: bool,
    /// Its user could write there: it must not get lost.
    sure: bool,
    /// Its user was made one who can only look before it was sent: it's in their drafts.
    viewed: bool,
    /// How often a repeating task had moved on then.
    occurrence: u64,
    /// The lists whose copies of the task had it at the last look before one was deleted for
    /// good ([`Run::look_at_going`]).
    held: BTreeSet<String>,
}

/// What the user did to one task, wherever it went.
#[derive(Debug, Default)]
struct Task {
    fields: BTreeMap<&'static str, Vec<Edit>>,
    /// Comments' `body` and `deletedAt` by their first text, and the lines of its checklist and
    /// its notes (never edited here).
    comments: BTreeMap<String, Vec<Edit>>,
    lines: BTreeMap<String, Vec<Edit>>,
    moves: usize,
    /// Who moved it out of and into which lists (user, space), themselves or by a sync that took
    /// it along after its parent.
    left: BTreeSet<(String, String)>,
    /// One of several copies was deleted for good.
    fewer: bool,
    /// The lists the other copies were in then, on any device; none once it has a new copy.
    others: BTreeSet<String>,
    /// A move of it was cut off by the app's end.
    cut: bool,
    purged: bool,
}

/// A task as a device holds it.
#[derive(Debug, Clone, PartialEq)]
struct Item {
    key: String,
    space: String,
    payload: Obj,
}

pub(super) struct Device {
    pub(super) phone: Phone,
    pub(super) person: usize,
    pub(super) name: String,
    pub(super) master: Zeroizing<[u8; 32]>,
}

/// Counted for each change that hadn't left its device when its user was made a viewer.
pub const UNSENT: &str = "unsent of one who may only look now";

pub struct Run {
    server: Server,
    clock: Clock,
    rng: Rng,
    accounts: Vec<Account>,
    devices: Vec<Device>,
    /// More devices, longer offline, cut off more often ([`Run::wide`]).
    wide: bool,
    /// Whether devices get full ([`Run::full`]).
    fills: bool,
    /// Whether owners keep changing who may only look ([`Run::roles`]).
    flips: bool,
    tasks: BTreeMap<String, Task>,
    /// Who could write where at the last look (user, space).
    writers: BTreeSet<(String, String)>,
    /// Who could write where once, and then no longer.
    shut_out: BTreeSet<(String, String)>,
    /// The task each comment is on, by their keys.
    comment_on: BTreeMap<String, String>,
    /// The lists deleted for good, and the tasks that go with them if the server agrees: by
    /// their IDs, their keys.
    lists_purged: Vec<(String, BTreeMap<String, String>)>,
    /// The tasks and comments the server had in a list deleted for good when last looked at before
    /// it went, also those a device had moved out of it (by the list, their keys).
    left_there: BTreeMap<String, BTreeSet<String>>,
    /// The tasks moved into a list deleted for good on the same device before the server heard of
    /// the move (by the list, their keys): the originals go too, with what others wrote there.
    moved_in: BTreeMap<String, BTreeSet<String>>,
    /// The times of the changes only the device that deleted a list for good had, and only there.
    /// They went with it even if the server then kept the list (it had a new owner by then).
    let_go: BTreeSet<String>,
    /// The key of every task and comment a device has held, by its ID.
    keys: BTreeMap<String, String>,
    /// What [`Run::watch`] logged last, by device.
    watched: BTreeMap<usize, String>,
    tokens: u64,
    step: usize,
    pub log: Vec<String>,
    /// How often each action ran, and how the sharing ones ended.
    pub counts: BTreeMap<String, usize>,
}

/// Enough of a list's ID to tell it by in the log.
fn short_id(id: &str) -> &str {
    id.get(..6).unwrap_or(id)
}

pub(super) fn fields(p: &Obj) -> Obj {
    p.get("fields")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default()
}

/// How often a repeating task moved on.
fn occurrence(p: &Obj) -> u64 {
    fields(p)
        .get("occurrence")
        .and_then(Value::as_u64)
        .unwrap_or(0)
}

pub(super) fn is(p: &Obj, kind: &str) -> bool {
    p.get("type").and_then(Value::as_str) == Some(kind)
}

/// The task a title belongs to (`T7 #12`: task `T7`); a completed copy of a repeating one is a
/// task of its own, by its day.
fn key_of(p: &Obj) -> Option<String> {
    let f = fields(p);
    let title = f.get("title")?.as_str()?;
    let marker = title.split(' ').next()?;
    let done = f.get("completedAt").is_some_and(|v| !v.is_null());
    if marker.starts_with('R') && done && f.get("repeat").is_none_or(Value::is_null) {
        return Some(format!(
            "{marker}@{}",
            f.get("start")?.get("date")?.as_str()?
        ));
    }
    Some(marker.to_owned())
}

fn items(records: &BTreeMap<String, LocalRecord>) -> BTreeMap<String, Item> {
    records
        .iter()
        .filter_map(|(id, r)| {
            let p = r.payload.as_ref().filter(|p| is(p, "item"))?;
            Some((
                id.clone(),
                Item {
                    key: key_of(p)?,
                    space: r.space_id.clone(),
                    payload: p.clone(),
                },
            ))
        })
        .collect()
}

/// The lines of a task's notes, a checkbox by its words: a checklist line added while the checklist
/// is off goes there as one.
fn notes_of(f: &Obj) -> impl Iterator<Item = &str> {
    let body = f.get("body").and_then(Value::as_str).unwrap_or_default();
    body.lines()
        .filter(|l| !l.is_empty())
        .map(|l| l.strip_prefix("- [ ] ").unwrap_or(l))
}

/// A comment's first text, without how often it was edited.
fn comment_key(body: &str) -> String {
    body.split(' ').next().unwrap_or_default().to_owned()
}

/// What to follow in a replayed run.
#[expect(
    clippy::disallowed_methods,
    reason = "what to follow comes from the environment"
)]
pub(super) fn watch_key() -> Option<String> {
    std::env::var("ENSYDO_E2E_WATCH").ok()
}

impl Device {
    /// The records of `held` that are `its`, and what waits here about them or names `key`.
    pub(super) fn holds(
        &self,
        held: &BTreeMap<String, LocalRecord>,
        key: &str,
        its: impl Fn(&LocalRecord, &Obj) -> bool,
    ) -> String {
        let mut lines = Vec::new();
        for (id, r) in held {
            let p = r.payload.as_ref().filter(|p| its(r, p));
            if p.is_some() {
                let (seq, dirty, space) = (r.seq, r.dirty, short_id(&r.space_id));
                let mut p = json!(p);
                // Test keys, but no log says keys.
                if let Some(key) = p.get_mut("key") {
                    *key = json!("…");
                }
                lines.push(format!("{id} in {space} seq {seq} dirty {dirty} {p}"));
            }
        }
        for name in ["rescued", "purges", "moveBases"] {
            let queue = self.phone.store.get_meta(name).unwrap();
            let queue: Vec<Value> =
                queue.map_or(vec![], |q| serde_json::from_str(&q).unwrap_or_default());
            let its = |v: &&Value| {
                let v = v.to_string();
                v.contains(&format!("\"{key} #"))
                    || lines
                        .iter()
                        .any(|l| l.get(..36).is_some_and(|id| v.contains(id)))
            };
            let its: Vec<String> = queue.iter().filter(its).map(Value::to_string).collect();
            lines.extend(its.into_iter().map(|v| format!("{name}: {v}")));
        }
        lines.join("\n      ")
    }

    /// A sharing action; its outcome, none when the app was killed during it. (The invitations
    /// the app looks at by itself meanwhile end after it.)
    pub(super) fn sharing(&mut self, server: &Server, event: &Sharing) -> Option<Outcome> {
        self.phone.sharing_ops.clear();
        self.phone.run(server, Event::Sharing(event.clone()));
        std::mem::take(&mut self.phone.sharing_ops)
            .into_iter()
            .find_map(|op| match op {
                SharingOp::Done { result, .. } => Some(result),
                SharingOp::Warn { .. } => None,
            })
    }

    pub(super) fn records(&self) -> BTreeMap<String, LocalRecord> {
        self.phone
            .store
            .all()
            .unwrap()
            .into_iter()
            .map(|r| (r.id.clone(), r))
            .collect()
    }

    /// What was deleted for good here (not by a move) and the server doesn't know yet.
    fn purging(&self) -> BTreeSet<String> {
        let queue = self.phone.store.get_meta("purges").unwrap();
        let queue: Vec<Value> = queue.map_or(vec![], |q| serde_json::from_str(&q).unwrap());
        queue
            .iter()
            .filter(|p| p.get("copies").is_none())
            .map(|p| p["id"].as_str().unwrap().to_owned())
            .collect()
    }

    /// The lists tasks were moved out of here that the server doesn't know yet, with the copies.
    fn moving_out(&self) -> Vec<(String, Vec<String>)> {
        let queue = self.phone.store.get_meta("purges").unwrap();
        let queue: Vec<Value> = queue.map_or(vec![], |q| serde_json::from_str(&q).unwrap());
        queue
            .iter()
            .filter_map(|p| {
                let copies = p.get("copies")?.as_array()?.iter();
                let copies = copies.filter_map(|c| Some(c.as_str()?.to_owned()));
                Some((p["space_id"].as_str()?.to_owned(), copies.collect()))
            })
            .collect()
    }

    /// The copies of moves cut off here that aren't finished, each with what it was copied from.
    fn cut_moves(&self) -> BTreeMap<String, String> {
        let queue = self.phone.store.get_meta("cutMoves").unwrap();
        let queue: Vec<Value> = queue.map_or(vec![], |q| serde_json::from_str(&q).unwrap());
        let mut pairs = BTreeMap::new();
        for m in &queue {
            let (from, to) = (m["copied"].as_array(), m["copies"].as_array());
            for (from, to) in from.unwrap().iter().zip(to.unwrap()) {
                pairs.insert(
                    to.as_str().unwrap().to_owned(),
                    from["id"].as_str().unwrap().to_owned(),
                );
            }
        }
        pairs
    }

    /// Opens the core and puts the app on screen.
    pub(super) fn start(&mut self, server: &Server, email: &str) {
        assert_eq!(self.phone.open(server), None, "{}: open", self.name);
        let now = self.phone.now();
        self.phone.run(
            server,
            Event::Screens(Screens::Start {
                now,
                zone: "Europe/Berlin".into(),
                me: Some(self.phone.user_id.clone()),
                inbox_name: "Inbox".into(),
                language: Language {
                    language: "en".into(),
                    day_first: true,
                },
                week_starts_on: None,
                server: None,
                email: Some(email.to_owned()),
            }),
        );
        self.phone.run(
            server,
            Event::Screens(Screens::Show {
                key: ScreenKey::Invitations,
            }),
        );
    }

    /// The lists this device knows it may only view: the app offers no changes there.
    fn watched(&self) -> BTreeSet<String> {
        let spaces = self.phone.store.get_meta("spaces").unwrap();
        let spaces: Vec<Value> = spaces.map_or(vec![], |s| serde_json::from_str(&s).unwrap());
        spaces
            .iter()
            .filter(|s| s["role"] == json!("viewer"))
            .filter_map(|s| Some(s["id"].as_str()?.to_owned()))
            .collect()
    }

    /// Lists in the trash here, and whether this device takes them for its user's own.
    fn trashed_lists(&self) -> Vec<(String, bool)> {
        let spaces = self.phone.store.get_meta("spaces").unwrap();
        let spaces: Vec<Value> = spaces.map_or(vec![], |s| serde_json::from_str(&s).unwrap());
        let others: BTreeSet<&str> = spaces
            .iter()
            .filter(|s| s["role"] != json!("owner"))
            .filter_map(|s| s["id"].as_str())
            .collect();
        self.records()
            .into_values()
            .filter_map(|r| {
                let f = fields(&r.payload.filter(|p| is(p, "list"))?);
                let own = !others.contains(r.space_id.as_str());
                f.get("deletedAt")
                    .is_some_and(|v| !v.is_null())
                    .then_some((r.space_id, own))
            })
            .collect()
    }

    /// Lists here that can be written in and aren't in the trash, with whether each is the
    /// Inbox.
    pub(super) fn lists(&self) -> Vec<(String, bool)> {
        let watched = self.watched();
        self.records()
            .into_values()
            .filter(|r| !watched.contains(&r.space_id))
            .filter_map(|r| {
                let p = r.payload.filter(|p| is(p, "list"))?;
                let f = fields(&p);
                (f.get("deletedAt").is_none_or(Value::is_null))
                    .then(|| (r.space_id, f.get("inbox") == Some(&json!(true))))
            })
            .collect()
    }
}

pub(super) fn sign_in(
    server: &Server,
    account: &Account,
    person: usize,
    name: &str,
    clock: &Clock,
) -> Device {
    let (token, master) = server.log_in(account);
    let mut phone = Phone::with_master_key(clock, name, Some(master.clone()));
    phone.token = Some(token);
    phone.user_id.clone_from(&account.user_id);
    let mut d = Device {
        phone,
        person,
        name: name.to_owned(),
        master,
    };
    d.start(server, &account.email);
    d
}

impl Run {
    pub fn new(seed: u64) -> Option<Self> {
        Self::start(seed, false)
    }

    /// Three devices each, offline for long, killed often, with more moves and deleted lists.
    pub fn wide(seed: u64) -> Option<Self> {
        Self::start(seed, true)
    }

    /// Devices that are full now and then: what they write fails, all of it or here and there.
    pub fn full(seed: u64) -> Option<Self> {
        let mut run = Self::start(seed, false)?;
        run.fills = true;
        Some(run)
    }

    /// Everyone has a list with someone else from the start, and its owner keeps changing whether
    /// they may only look, also while their changes wait.
    pub fn roles(seed: u64) -> Option<Self> {
        let mut run = Self::start(seed, false)?;
        run.flips = true;
        run.share_first_lists();
        Some(run)
    }

    /// Everyone's first list, with the next person in it.
    fn share_first_lists(&mut self) {
        for person in 0..self.accounts.len() {
            let first = |r: &Self, p: usize| r.devices.iter().position(|d| d.person == p).unwrap();
            let (owner, other) = (
                first(self, person),
                first(self, (person + 1) % self.accounts.len()),
            );
            let mut lists = self.devices[owner].lists().into_iter();
            let list = lists.find(|(_, inbox)| !inbox).unwrap().0;
            let email = self.accounts[self.devices[other].person].email.clone();
            let invite = Sharing::Invite {
                now: self.devices[owner].phone.now(),
                list,
                email,
                role: Some(Role::Editor),
                trusted_fingerprint: None,
            };
            let out = self.devices[owner].phone.sharing(&self.server, &invite);
            assert!(matches!(out, Outcome::Invited { .. }), "{out:?}");
            let now = self.devices[other].phone.now();
            let receive = Sharing::ReceiveShares { now, ask: None };
            let out = self.devices[other].phone.sharing(&self.server, &receive);
            let Outcome::Received { invitations, .. } = out else {
                panic!("{out:?}");
            };
            let accept = Sharing::Accept {
                now,
                share_id: invitations[0].share_id.clone(),
                verified: false,
                expected_fingerprint: None,
                space_id: None,
            };
            let out = self.devices[other].sharing(&self.server, &accept);
            assert!(matches!(out, Some(Outcome::Joined { .. })), "{out:?}");
        }
        for d in &mut self.devices {
            assert_eq!(d.phone.sync(&self.server), None);
        }
        self.writers = self.members();
    }

    fn start(seed: u64, wide: bool) -> Option<Self> {
        let server = Server::start_discoverable()?;
        replay_randomness(seed);
        let clock = Clock::new();
        let mut rng = Rng(seed ^ 0x115_7500);
        let mut accounts = Vec::new();
        let mut devices = Vec::new();
        let mut log = Vec::new();
        let people = if seed.is_multiple_of(3) { 3 } else { 2 };
        for (person, name) in ["ana", "bob", "cem"].into_iter().take(people).enumerate() {
            let account = server.sign_up(name);
            for i in 0..if wide { 3 } else { 2 } {
                // Half of the clocks are off, by up to an hour.
                let off = if rng.chance(50) {
                    0
                } else {
                    i64::try_from(rng.below(7_200_000)).unwrap() - 3_600_000
                };
                let name = format!("{name}-{i}");
                log.push(format!("{name}'s clock is off by {} s", off / 1000));
                let mut d = sign_in(&server, &account, person, &name, &clock.off_by(off));
                let now = d.phone.now();
                let out = d.phone.sharing(&server, &Sharing::RegisterIdentity { now });
                assert_eq!(out, Outcome::Registered);
                if i == 0 {
                    d.phone
                        .run(&server, Event::Lists(Lists::EnsureInbox { now }));
                    for n in 0..2 {
                        let now = d.phone.now();
                        d.phone.run(
                            &server,
                            Event::Lists(Lists::Create {
                                now,
                                name: format!("{name} {n}"),
                                icon: None,
                                color: None,
                                board: false,
                                template: None,
                                into: None,
                                for_routine: false,
                            }),
                        );
                    }
                }
                assert_eq!(d.phone.sync(&server), None);
                devices.push(d);
            }
            accounts.push(account);
        }
        let mut run = Self {
            server,
            clock,
            rng,
            accounts,
            devices,
            wide,
            fills: false,
            flips: false,
            tasks: BTreeMap::new(),
            writers: BTreeSet::new(),
            shut_out: BTreeSet::new(),
            comment_on: BTreeMap::new(),
            lists_purged: Vec::new(),
            left_there: BTreeMap::new(),
            moved_in: BTreeMap::new(),
            let_go: BTreeSet::new(),
            keys: BTreeMap::new(),
            watched: BTreeMap::new(),
            tokens: 0,
            step: 0,
            log,
            counts: BTreeMap::new(),
        };
        run.writers = run.members();
        Some(run)
    }

    fn token(&mut self) -> u64 {
        self.tokens += 1;
        self.tokens
    }

    fn say(&mut self, d: usize, what: &str) {
        let name = &self.devices[d].name;
        self.log.push(format!("{}: {name} {what}", self.step));
    }

    fn count(&mut self, what: &str) {
        *self.counts.entry(what.to_owned()).or_default() += 1;
    }

    /// Who may write in which space, as the server has it.
    fn members(&self) -> BTreeSet<(String, String)> {
        self.server
            .text(
                "select coalesce(string_agg(user_id || ' ' || space_id, ','), '') \
                 from space_members where role <> 'viewer'",
            )
            .split(',')
            .filter_map(|s| s.split_once(' '))
            .map(|(u, s)| (u.to_owned(), s.to_owned()))
            .collect()
    }

    /// Whether the server lets `user` only look at `space`.
    fn may_only_look(&self, user: &str, space: &str) -> bool {
        self.server.count(&format!(
            "select count(*) from space_members \
             where user_id = '{user}' and space_id = '{space}' and role = 'viewer'"
        )) == 1
    }

    /// Whether the server lets `person` write in `space` (their own new list isn't there yet).
    fn may_write(&self, person: usize, space: &str) -> bool {
        let user = &self.accounts[person].user_id;
        self.writers.contains(&(user.clone(), space.to_owned()))
            || !self.lists_purged.iter().any(|(l, _)| l == space)
                && self
                    .server
                    .count(&format!("select count(*) from spaces where id = '{space}'"))
                    == 0
    }

    /// After a step: which changes left their device, and whose no longer can.
    fn sweep(&mut self) {
        let records: Vec<_> = self.devices.iter().map(Device::records).collect();
        let now = self.members();
        let before = std::mem::replace(&mut self.writers, now);
        let users: Vec<String> = self.accounts.iter().map(|a| a.user_id.clone()).collect();
        let people: Vec<usize> = self.devices.iter().map(|d| d.person).collect();
        let lost: BTreeSet<_> = before.difference(&self.writers).cloned().collect();
        self.shut_out.extend(lost.iter().cloned());
        let viewed: BTreeSet<_> = lost
            .iter()
            .filter(|(user, space)| self.may_only_look(user, space))
            .cloned()
            .collect();
        self.watch(&records);
        for (d, held) in self.devices.iter().zip(&records) {
            let comments = held.iter().filter_map(|(id, r)| {
                let p = r.payload.as_ref().filter(|p| is(p, "comment"))?;
                let body = fields(p).get("body")?.as_str().map(comment_key)?;
                Some((id.clone(), body))
            });
            self.keys.extend(comments);
            let held = items(held);
            let keys = held.iter().map(|(id, i)| (id.clone(), i.key.clone()));
            self.keys.extend(keys);
            for (space, copies) in d.moving_out() {
                for item in copies.iter().filter_map(|c| held.get(c)) {
                    let t = self.tasks.entry(item.key.clone()).or_default();
                    for list in [&space, &item.space] {
                        t.left.insert((users[d.person].clone(), list.clone()));
                    }
                }
            }
        }
        for task in self.tasks.values_mut() {
            for e in task
                .fields
                .values_mut()
                .chain(task.comments.values_mut())
                .chain(task.lines.values_mut())
                .flatten()
                .filter(|e| !e.pushed)
            {
                // Lost first: what this very step pushed was pushed before nobody else's step.
                let there = (users[people[e.phone]].clone(), e.space.clone());
                if lost.contains(&there) {
                    e.viewed = e.sure && viewed.contains(&there);
                    e.sure = false;
                }
                // (Not the activity log's entry of it, which may stay here a while.)
                let its = |p: &Obj| (is(p, "item") || is(p, "comment")) && has_edit(p, e);
                let held: Vec<&LocalRecord> = records[e.phone]
                    .values()
                    .filter(|r| r.payload.as_ref().is_some_and(its))
                    .collect();
                if let Some(r) = held.first() {
                    e.space.clone_from(&r.space_id);
                    e.pushed = held.iter().all(|r| !r.dirty);
                }
            }
        }
    }

    /// Follows one task (`ENSYDO_E2E_WATCH=T56`): logs how each device holds it when that
    /// changed.
    fn watch(&mut self, records: &[BTreeMap<String, LocalRecord>]) {
        let Some(key) = watch_key() else {
            return;
        };
        // A list's ID: who holds which of its keys, whom it names, and what waits on the server.
        let list = (key.len() == 36).then_some(&key);
        if let Some(list) = list {
            let waiting = self.server.text(&format!(
                "select coalesce(string_agg(concat_ws(' ', kind, from_user, to_user, created_at), E'\n      ' order by created_at), '') from space_shares \
                 where space_id = '{list}'"
            ));
            let there = self.server.text(&format!(
                "select coalesce(string_agg(user_id || ' ' || role, ', ' order by user_id), '') \
                 from space_members where space_id = '{list}'"
            ));
            let now = format!("{there}\n      {waiting}");
            if self.watched.get(&usize::MAX) != Some(&now) {
                self.log.push(format!("  >> server:\n      {now}"));
                self.watched.insert(usize::MAX, now);
            }
        }
        for (d, held) in records.iter().enumerate() {
            let now = self.devices[d].holds(held, &key, |r, p| match list {
                Some(list) => {
                    p.get("spaceId") == Some(&json!(list))
                        || r.space_id == *list
                            && (is(p, "member") || is(p, "invited") || is(p, "owner"))
                }
                None => is(p, "item") && key_of(p).as_ref() == Some(&key),
            });
            if self.watched.get(&d) != Some(&now) {
                let name = &self.devices[d].name;
                self.log.push(format!("  >> {key} on {name}:\n      {now}"));
                self.watched.insert(d, now);
            }
        }
    }

    /// Notes what an action on device `d` changed there.
    fn note(
        &mut self,
        d: usize,
        before: &BTreeMap<String, LocalRecord>,
        after: &BTreeMap<String, LocalRecord>,
    ) {
        let person = self.devices[d].person;
        let cut = self.devices[d].cut_moves();
        let (old, new) = (items(before), items(after));
        let mut notes: Vec<(String, u8, String, Edit)> = Vec::new();
        let mut sure: BTreeMap<String, bool> = BTreeMap::new();
        for (id, r) in after {
            if before.get(id).and_then(|b| b.payload.as_ref()) != r.payload.as_ref()
                && !sure.contains_key(&r.space_id)
            {
                sure.insert(r.space_id.clone(), self.may_write(person, &r.space_id));
            }
        }
        let edit = |value: Value, stamp: String, seen: Option<Value>, space: &str| Edit {
            value,
            stamp,
            seen,
            phone: d,
            space: space.to_owned(),
            pushed: false,
            sure: sure.get(space).copied().unwrap_or(true),
            viewed: false,
            occurrence: 0,
            held: BTreeSet::new(),
        };
        for (id, item) in &new {
            // What it was: itself, or what it was moved from.
            let was = old.get(id).or_else(|| {
                old.iter()
                    .find(|(i, o)| o.key == item.key && !new.contains_key(*i))
                    .map(|(_, o)| o)
                    .or_else(|| old.get(cut.get(id)?))
            });
            if was == Some(item) {
                continue;
            }
            if let Some(w) = was.filter(|w| w.space != item.space) {
                let t = self.tasks.entry(item.key.clone()).or_default();
                t.moves += 1;
                t.cut |= cut.contains_key(id);
                t.left
                    .insert((self.accounts[person].user_id.clone(), w.space.clone()));
            }
            let (f, o) = (
                fields(&item.payload),
                was.map(|w| fields(&w.payload)).unwrap_or_default(),
            );
            for name in FIELDS {
                let stamp = time_of(&item.payload, name);
                let old_stamp = was.map(|w| time_of(&w.payload, name)).unwrap_or_default();
                let value = f.get(name).cloned().unwrap_or(Value::Null);
                let prev = o.get(name).cloned().unwrap_or(Value::Null);
                if stamp.is_empty() || (stamp == old_stamp && value == prev) {
                    continue;
                }
                let e = Edit {
                    occurrence: occurrence(&item.payload),
                    ..edit(value, stamp, was.map(|_| prev), &item.space)
                };
                notes.push((item.key.clone(), 0, name.into(), e));
            }
            let lines = |f: &Obj| -> BTreeMap<String, Value> {
                f.get("checklist")
                    .and_then(Value::as_object)
                    .into_iter()
                    .flatten()
                    .map(|(k, v)| (k.clone(), v.clone()))
                    .collect()
            };
            let had: Vec<String> = notes_of(&o).map(str::to_owned).collect();
            for line in notes_of(&f).filter(|l| !had.iter().any(|h| h == l)) {
                let e = edit(
                    json!(line),
                    time_of(&item.payload, "body"),
                    None,
                    &item.space,
                );
                notes.push((item.key.clone(), 2, line.to_owned(), e));
            }
            let had = lines(&o);
            for (k, line) in lines(&f) {
                if !had.contains_key(&k) {
                    let text = line["fields"]["text"].clone();
                    let stamp = line["t"].as_str().unwrap_or_default().to_owned();
                    notes.push((
                        item.key.clone(),
                        2,
                        text.as_str().unwrap().into(),
                        edit(text, stamp, None, &item.space),
                    ));
                }
            }
        }
        for (id, r) in after {
            let Some(p) = r.payload.as_ref().filter(|p| is(p, "comment")) else {
                continue;
            };
            let f = fields(p);
            let body = f["body"].clone();
            let key = comment_key(body.as_str().unwrap());
            // One still on the ID its task had before a move is known from before.
            let on = f["item"].as_str().and_then(|i| new.get(i));
            let Some(on) = on.map(|i| &i.key).or(self.comment_on.get(&key)).cloned() else {
                continue;
            };
            self.comment_on.insert(key.clone(), on.clone());
            let was = before
                .get(id)
                .or_else(|| {
                    before.values().find(|b| {
                        b.payload.as_ref().is_some_and(|p| {
                            is(p, "comment")
                                && !after.contains_key(&b.id)
                                && comment_key(fields(p)["body"].as_str().unwrap()) == key
                        })
                    })
                })
                .and_then(|b| b.payload.as_ref());
            for name in ["body", "deletedAt"] {
                let value = f.get(name).cloned().unwrap_or(Value::Null);
                let prev = was.map(|p| fields(p).get(name).cloned().unwrap_or(Value::Null));
                if prev.clone().unwrap_or(Value::Null) != value {
                    let e = edit(value, time_of(p, name), prev, &r.space_id);
                    notes.push((on.clone(), 1, format!("{key} {name}"), e));
                }
            }
        }
        for (key, kind, name, e) in notes {
            let t = self.tasks.entry(key).or_default();
            match kind {
                0 => {
                    let name = FIELDS.iter().find(|f| **f == name).unwrap();
                    t.fields.entry(name).or_default().push(e);
                }
                1 => t.comments.entry(name).or_default().push(e),
                _ => t.lines.entry(name).or_default().push(e),
            }
        }
        let still: BTreeSet<&String> = new.values().map(|i| &i.key).collect();
        for gone in old.values().filter(|o| !still.contains(&o.key)) {
            self.tasks.entry(gone.key.clone()).or_default().purged = true;
        }
        let count =
            |of: &BTreeMap<String, Item>, key: &str| of.values().filter(|i| i.key == key).count();
        for key in still {
            if count(&new, key) < count(&old, key) {
                let all = self.devices.iter().map(|d| items(&d.records()));
                let others = all.flatten().filter(|(id, i)| {
                    i.key == *key && (new.contains_key(id) || !old.contains_key(id))
                });
                let others = others.map(|(_, i)| i.space).collect();
                let t = self.tasks.entry(key.clone()).or_default();
                t.fewer = true;
                t.others = others;
            } else if new
                .iter()
                .any(|(id, i)| i.key == *key && !old.contains_key(id))
            {
                self.tasks.entry(key.clone()).or_default().others.clear();
            }
        }
    }

    /// Sends `event` as the app on device `d`, noting what it changed; the app may be killed
    /// during it, and starts again then.
    fn act(&mut self, d: usize, event: Event, what: &str, may_die: bool) {
        self.say(d, what);
        let before = self.devices[d].records();
        // A move is where being cut off matters most, and it asks for more.
        let moving = matches!(event, Event::Batch(Batch::Move { .. }));
        let (often, long) = if moving { (30, 40) } else { (6, 14) };
        let often = if self.wide { often * 2 } else { often };
        if may_die && self.rng.chance(often) {
            let n = self.rng.below(long);
            self.devices[d].phone.kill_after = Some(n);
        }
        let purge = matches!(event, Event::History(History::PurgeItems { .. }));
        let queued = self.devices[d].purging();
        let unsaved = self.devices[d].phone.unsaved;
        let done = self.devices[d].phone.done.len();
        self.devices[d].phone.run(&self.server, event);
        if self.devices[d].phone.unsaved > unsaved {
            self.say(d, "  couldn't save (all of) that");
            self.count("unsaved");
            self.told_right(d, done, &before);
        }
        let killed = self.devices[d].phone.killed || self.devices[d].phone.unsaved > unsaved;
        self.revive(d);
        let mut after = self.devices[d].records();
        if purge && killed {
            // Deleting for good queues the deletion first: when the app is killed before the
            // records go too, the next sync does the rest. (Only what this queued: a deletion
            // nobody asked for is what the test is there to find.)
            let going = self.devices[d].purging();
            after.retain(|id, _| !going.contains(id) || queued.contains(id));
        }
        self.note(d, &before, &after);
    }

    /// Whether the person was told what became of an edit on a full device: a failure only for
    /// what isn't there (or they add the task again and have it twice), and never none for that.
    fn told_right(&self, d: usize, done: usize, before: &BTreeMap<String, LocalRecord>) {
        let phone = &self.devices[d].phone;
        let after = self.devices[d].records();
        for (call, error) in &phone.done[done..] {
            let Call::Write { id } = call else { continue };
            let payload = |of: &BTreeMap<String, LocalRecord>| of.get(id)?.payload.clone();
            let saved = payload(before) != payload(&after);
            assert_eq!(saved, error.is_none(), "{id} on device {d}: {error:?}");
        }
    }

    fn revive(&mut self, d: usize) {
        let device = &mut self.devices[d];
        device.phone.kill_after = None;
        if device.phone.killed {
            device.phone.reopen(device.master.clone());
            let email = &self.accounts[device.person].email;
            device.start(&self.server, email);
            self.say(d, "  was killed there, and started again");
            self.count("killed");
        }
    }

    fn write(space: &str, id: &str, now: i64, fields: Value) -> Event {
        let Value::Object(fields) = fields else {
            panic!("fields must be an object")
        };
        Event::Sync(Sync::Write {
            now,
            record: RecordRef {
                space_id: space.to_owned(),
                id: id.to_owned(),
                key_id: String::new(),
            },
            fields: fields as Obj,
        })
    }

    pub fn step(&mut self, i: usize) {
        self.step = i;
        self.look_at_going();
        self.clock
            .advance(1 + i64::try_from(self.rng.below(3000)).unwrap());
        let d = self.rng.below(self.devices.len());
        if self.fills && self.rng.chance(40) {
            // (Mostly a write here and there: that breaks a sync off in its middle.)
            let full = [0, 0, 10, 15, 20, 30, 100][self.rng.below(7)];
            if full != self.devices[d].phone.full {
                self.devices[d].phone.full = full;
                self.say(d, &format!("has no room for {full} of 100 writes"));
            }
        }
        let now = self.devices[d].phone.now();
        let held = self.devices[d].records();
        let watched = self.devices[d].watched();
        // The app shows no tasks of a list in the trash.
        let in_trash = self.devices[d].trashed_lists();
        let all: Vec<(String, Item)> = items(&held)
            .into_iter()
            .filter(|(_, i)| {
                !watched.contains(&i.space) && !in_trash.iter().any(|(l, _)| *l == i.space)
            })
            .collect();
        let null = |i: &Item, f: &str| fields(&i.payload).get(f).is_none_or(Value::is_null);
        let open: Vec<_> = all.iter().filter(|(_, i)| null(i, "deletedAt")).collect();
        let trashed: Vec<_> = all.iter().filter(|(_, i)| !null(i, "deletedAt")).collect();
        let picked = (!open.is_empty()).then(|| open[self.rng.below(open.len())].clone());
        if self.flips && self.rng.chance(12) {
            self.flip_role();
            return;
        }
        let mut roll = self.rng.below(100);
        // Moves and lists going meet what others did far away: more of them.
        if self.wide && self.rng.chance(12) {
            roll = if self.rng.chance(50) { 50 } else { 78 };
        }
        match roll {
            0..11 => self.add(d, now, &open),
            11..18 => {
                let Some((id, item)) = picked else { return };
                let title = self.new_title(&item);
                let e = Self::write(&item.space, &id, now, json!({ "title": title }));
                self.act(d, e, &format!("titles {} {title}", item.key), true);
            }
            18..22 => {
                let Some((id, item)) = picked else { return };
                if item.key.starts_with('R') {
                    return;
                }
                let day = self.token();
                let date = format!(
                    "20{:02}-{:02}-{:02}",
                    30 + day / 336,
                    1 + day / 28 % 12,
                    1 + day % 28
                );
                let e = Event::Batch(Batch::Date {
                    now,
                    ids: vec![id],
                    start: Some(json!({ "date": date, "time": null })),
                });
                self.act(d, e, &format!("dates {} {date}", item.key), true);
            }
            22..30 => {
                let Some((id, item)) = picked else { return };
                if item.key.contains('@') {
                    return; // the record of a day a repeating task was done
                }
                let ids = vec![id];
                let e = if null(&item, "completedAt") {
                    Batch::Complete { now, ids }
                } else {
                    Batch::Reopen { now, ids }
                };
                self.act(d, Event::Batch(e), &format!("ticks {}", item.key), true);
            }
            30..33 => {
                let Some((id, item)) = picked else { return };
                let priority = u8::try_from(self.rng.below(4)).unwrap();
                let e = Event::Batch(Batch::Priority {
                    now,
                    ids: vec![id],
                    priority,
                });
                self.act(
                    d,
                    e,
                    &format!("priority of {} = {priority}", item.key),
                    true,
                );
            }
            33..38 => self.comment(d, now, &held, picked),
            38..40 => {
                let Some((id, item)) = picked else { return };
                if item.key.contains('@') {
                    return;
                }
                // A line of its own, first or last: two devices' lines both have to stay.
                let line = format!("n{}.", self.token());
                let had = fields(&item.payload);
                let had = had.get("body").and_then(Value::as_str).unwrap_or_default();
                let body = match had {
                    "" => line.clone(),
                    had if self.rng.chance(50) => format!("{line}\n{had}"),
                    had => format!("{had}\n{line}"),
                };
                let e = Self::write(&item.space, &id, now, json!({ "body": body }));
                self.act(d, e, &format!("notes of {} + {line}", item.key), true);
            }
            40..44 => {
                let Some((id, item)) = picked else { return };
                let text = format!("line{}.", self.token());
                let e = Event::Checklist(Checklist::Add {
                    now,
                    id,
                    text: text.clone(),
                    after: None,
                });
                self.act(d, e, &format!("checklist of {} + {text}", item.key), true);
            }
            44..47 => {
                let Some((id, item)) = picked else { return };
                let e = Event::Batch(Batch::Trash { now, ids: vec![id] });
                self.act(d, e, &format!("trashes {}", item.key), true);
            }
            47..50 => {
                if trashed.is_empty() {
                    return;
                }
                let (id, item) = trashed[self.rng.below(trashed.len())].clone();
                let ids = vec![id];
                if self.rng.chance(25) {
                    let e = Event::History(History::PurgeItems { now, ids });
                    self.act(d, e, &format!("deletes {} for good", item.key), true);
                } else {
                    let e = Event::Batch(Batch::Restore { now, ids });
                    self.act(d, e, &format!("restores {}", item.key), true);
                }
            }
            50..57 => {
                let Some((id, item)) = picked else { return };
                let to: Vec<String> = self.devices[d]
                    .lists()
                    .into_iter()
                    .map(|(l, _)| l)
                    .filter(|l| *l != item.space)
                    .collect();
                if to.is_empty() {
                    return;
                }
                let list_id = to[self.rng.below(to.len())].clone();
                let what = format!("moves {} to {}", item.key, short_id(&list_id));
                let e = Event::Batch(Batch::Move {
                    now,
                    ids: vec![id],
                    list_id,
                    section: None,
                    notebook: false,
                    members: None,
                });
                self.count("move");
                self.act(d, e, &what, true);
            }
            57..68 => self.share(d, now),
            68..72 => {
                let offline = !self.devices[d].phone.offline;
                // Back online only after a long while.
                if self.wide && !offline && self.rng.chance(75) {
                    return;
                }
                self.devices[d].phone.offline = offline;
                self.say(
                    d,
                    if offline {
                        "goes offline"
                    } else {
                        "is back online"
                    },
                );
            }
            72..77 => {
                let faults = [
                    Fault::LoseAnswer,
                    Fault::Unsent,
                    Fault::Twice,
                    Fault::Unavailable,
                ];
                let fault = faults[self.rng.below(faults.len())];
                let paths = ["/sync/push", "/sync/pull", "/shares", "/spaces"];
                let path = paths[self.rng.below(paths.len())];
                self.devices[d].phone.faults.push((path.into(), fault));
                self.say(d, &format!("will meet {fault:?} at {path}"));
            }
            77 => {
                self.clock.advance(86_400_000);
                self.log.push(format!("{i}: a day passes"));
                for d in &mut self.devices {
                    let now = d.phone.now();
                    d.phone
                        .run(&self.server, Event::Screens(Screens::Tick { now }));
                }
            }
            78..81 => self.list(d, now, &in_trash),
            _ => self.sync(d, picked),
        }
        self.sweep();
    }

    fn new_title(&mut self, item: &Item) -> String {
        let n = self.token();
        format!("{} #{n}", item.key.split('@').next().unwrap())
    }

    fn add(&mut self, d: usize, now: i64, open: &[&(String, Item)]) {
        let lists = self.devices[d].lists();
        let (list, _) = lists[self.rng.below(lists.len())].clone();
        let n = self.token();
        let repeats = self.rng.chance(25);
        let key = format!("{}{n}", if repeats { 'R' } else { 'T' });
        let mut f = json!({ "title": format!("{key} #0"), "order": "a0" });
        if repeats {
            f["start"] = json!({ "date": "2026-01-05", "time": null });
            f["repeat"] = json!({ "freq": "daily", "interval": 1 });
        }
        let parents: Vec<_> = open.iter().filter(|(_, i)| i.space == list).collect();
        if !parents.is_empty() && self.rng.chance(25) {
            f["parent"] = json!(parents[self.rng.below(parents.len())].0);
        }
        let e = Self::write(&list, &task(n), now, f);
        self.act(d, e, &format!("adds {key} to {}", short_id(&list)), true);
    }

    fn comment(
        &mut self,
        d: usize,
        now: i64,
        held: &BTreeMap<String, LocalRecord>,
        picked: Option<(String, Item)>,
    ) {
        let Some((task_id, item)) = picked else {
            return;
        };
        let me = self.devices[d].phone.user_id.clone();
        let mine: Vec<(String, String)> = held
            .values()
            .filter_map(|r| {
                let p = r.payload.as_ref().filter(|p| is(p, "comment"))?;
                let f = fields(p);
                (!self.devices[d].watched().contains(&r.space_id)
                    && f["author"] == json!(me)
                    && f.get("deletedAt").is_none_or(Value::is_null))
                .then(|| (r.id.clone(), f["body"].as_str().unwrap().to_owned()))
            })
            .collect();
        if !mine.is_empty() && self.rng.chance(50) {
            let (id, body) = mine[self.rng.below(mine.len())].clone();
            if self.rng.chance(25) {
                let e = Event::Comments(Comments::Delete { now, id, on: None });
                self.act(d, e, &format!("deletes comment {body}"), true);
            } else {
                let was = Some(body.clone());
                let body = format!("{} #{}", comment_key(&body), self.token());
                let e = Event::Comments(Comments::Edit {
                    now,
                    id,
                    body: body.clone(),
                    was,
                    on: None,
                });
                self.act(d, e, &format!("edits comment to {body}"), true);
            }
            return;
        }
        let body = format!("c{} #0", self.token());
        let e = Event::Comments(Comments::Add {
            now,
            task_id,
            body: body.clone(),
        });
        self.act(d, e, &format!("comments {body} on {}", item.key), true);
    }

    /// A list to the trash, out of it or deleted for good.
    fn list(&mut self, d: usize, now: i64, in_trash: &[(String, bool)]) {
        let in_trash: Vec<&String> = in_trash
            .iter()
            .filter_map(|(l, own)| own.then_some(l))
            .collect();
        if in_trash.is_empty() || self.rng.chance(40) {
            let lists = self.devices[d].lists();
            let lists: Vec<_> = lists.into_iter().filter(|(_, inbox)| !inbox).collect();
            // One stays, so there's always something to share.
            if lists.len() < 2 {
                return;
            }
            let id = lists[self.rng.below(lists.len())].0.clone();
            let what = format!("trashes list {}", short_id(&id));
            let e = Event::Lists(Lists::Trash {
                now,
                id,
                with_lists: false,
            });
            self.count("list trashed");
            self.act(d, e, &what, true);
            return;
        }
        let id = in_trash[self.rng.below(in_trash.len())].clone();
        if self.rng.chance(60) {
            let what = format!("restores list {}", short_id(&id));
            self.count("list restored");
            self.act(d, Event::Lists(Lists::Restore { now, id }), &what, true);
            return;
        }
        self.say(d, &format!("deletes list {} for good", short_id(&id)));
        self.count("list deleted for good");
        // Also what only this device has there.
        let here = items(&self.devices[d].records());
        let here = here.into_iter().filter(|(_, i)| i.space == id);
        let here: BTreeMap<String, String> = here.map(|(id, i)| (id, i.key)).collect();
        let moving = self.devices[d].moving_out().into_iter();
        let moved_in = moving.flat_map(|(_, copies)| copies);
        let moved_in = moved_in.filter_map(|c| here.get(&c).cloned()).collect();
        self.moved_in.insert(id.clone(), moved_in);
        self.lists_purged.push((id.clone(), here));
        self.look_at_going();
        for t in self.tasks.values() {
            let edits = t.fields.values().chain(t.comments.values());
            let edits = edits.chain(t.lines.values()).flatten();
            let own = edits.filter(|e| e.phone == d && !e.pushed);
            let only_there = own.filter(|e| {
                let mut held = e.held.iter();
                e.space == id && held.all(|l| *l == id)
            });
            self.let_go.extend(only_there.map(|e| e.stamp.clone()));
        }
        if self.rng.chance(20) {
            let n = self.rng.below(14);
            self.devices[d].phone.kill_after = Some(n);
        }
        let e = Event::History(History::PurgeList { now, id });
        self.devices[d].phone.run(&self.server, e);
        self.revive(d);
    }

    /// Which of the lists deleted for good the server doesn't have (any more).
    fn gone_lists(&self) -> BTreeSet<String> {
        if self.lists_purged.is_empty() {
            return BTreeSet::new();
        }
        let there = self.server.text(
            "select coalesce(string_agg(id::text, ','), '') from spaces where deleted_at is null",
        );
        let there: BTreeSet<&str> = there.split(',').collect();
        let lists = self.lists_purged.iter().map(|(l, _)| l);
        lists
            .filter(|l| !there.contains(l.as_str()))
            .cloned()
            .collect()
    }

    /// Looks at what goes with the lists deleted for good, as long as the server doesn't know: what
    /// got there until then goes too, but none moved out of it on any device. One the server never
    /// had, on another device than the one that deletes the list, is to be kept as a draft there.
    fn look_at_going(&mut self) {
        let gone = self.gone_lists();
        if self.lists_purged.iter().all(|(l, _)| gone.contains(l)) {
            return;
        }
        let live = self.server.text(
            "select coalesce(string_agg(id::text, ','), '') from records \
             where ciphertext is not null",
        );
        let live: BTreeSet<&str> = live.split(',').collect();
        let mut held: BTreeMap<String, (Item, bool)> = BTreeMap::new();
        // What the server has, or only a device yet, with its times (and all it says).
        let mut texts: Vec<(usize, bool, LocalRecord, String)> = Vec::new();
        for (n, d) in self.devices.iter().enumerate() {
            let records = d.records();
            for r in records.values() {
                let kinds = ["item", "comment"];
                if let Some(p) = &r.payload
                    && kinds.iter().any(|k| is(p, k))
                {
                    let there = r.seq == 0 || live.contains(r.id.as_str());
                    texts.push((n, there, r.clone(), Value::Object(p.clone()).to_string()));
                }
            }
            for (id, item) in items(&records) {
                let synced = records[&id].seq > 0;
                held.entry(id).or_insert((item, false)).1 |= synced;
            }
        }
        for (key, task) in &mut self.tasks {
            let edits = task.fields.values_mut().chain(task.comments.values_mut());
            for e in edits.chain(task.lines.values_mut()).flatten() {
                // One of the checklist goes into the notes when that's off, and has another time there.
                let line = e.value.as_str();
                let line = line.filter(|v| v.starts_with('n') || v.starts_with("line"));
                let now: BTreeSet<String> = texts
                    .iter()
                    .filter(|(d, there, r, _)| *there || waits_there(e, *d, r.dirty))
                    // The record of a day done has its repeating task's times.
                    .filter(|(_, _, r, _)| {
                        let p = r.payload.as_ref().filter(|p| is(p, "item"));
                        p.is_none_or(|p| key_of(p).as_ref() == Some(key))
                    })
                    .filter(|(_, _, _, text)| {
                        text.contains(&e.stamp) || line.is_some_and(|l| text.contains(l))
                    })
                    .map(|(_, _, r, _)| r.space_id.clone())
                    .collect();
                // Held nowhere: where it was last, as the device that deleted the list has none
                // of it any more.
                if !now.is_empty() {
                    e.held = now;
                }
            }
        }
        for (list, going) in &mut self.lists_purged {
            if gone.contains(list) {
                continue;
            }
            let there = self.server.text(&format!(
                "select coalesce(string_agg(id::text, ','), '') from records \
                 where space_id = '{list}' and ciphertext is not null"
            ));
            let there = there.split(',').filter_map(|id| self.keys.get(id));
            self.left_there
                .insert(list.clone(), there.cloned().collect());
            for (id, (item, synced)) in &held {
                if *synced && item.space == *list {
                    going.insert(id.clone(), item.key.clone());
                }
            }
            for (item, _) in held.values().filter(|(i, _)| i.space != *list) {
                let f = fields(&item.payload);
                let ids = f.get("formerIds").and_then(Value::as_array);
                for id in ids.into_iter().flatten().filter_map(Value::as_str) {
                    going.remove(id);
                }
            }
        }
    }

    /// Whether `person` changed something in `list` that hasn't left their device.
    fn has_unsent(&self, person: usize, list: &str) -> bool {
        let edits = |t: &Task| {
            let edits = t.fields.values().chain(t.comments.values());
            edits.flatten().any(|e| {
                e.sure && !e.pushed && e.space == list && self.devices[e.phone].person == person
            })
        };
        self.tasks.values().any(edits)
    }

    /// The owner of a shared list lets someone in it only look, or change it again.
    fn flip_role(&mut self) {
        let shared = self.server.text(
            "select coalesce(string_agg(concat_ws(' ', o.user_id, m.space_id, m.user_id, m.role), \
             ',' order by m.space_id, m.user_id), '') \
             from space_members m join space_members o using (space_id) \
             join spaces s on s.id = m.space_id \
             where s.kind = 'list' and o.role = 'owner' and m.role <> 'owner'",
        );
        // In the run's own order: the IDs are other ones each time.
        let mut shared: Vec<(usize, usize, String, bool)> = shared
            .split(',')
            .filter_map(|line| {
                let [owner, list, user, role] = line.split(' ').collect::<Vec<_>>()[..] else {
                    return None;
                };
                let person = |id: &str| self.accounts.iter().position(|a| a.user_id == id);
                let looks = role == "viewer";
                Some((person(owner)?, person(user)?, list.to_owned(), looks))
            })
            .collect();
        shared.sort();
        if shared.is_empty() {
            return;
        }
        // Mostly someone whose changes there haven't been sent.
        let waiting: Vec<_> = shared
            .iter()
            .filter(|(_, user, list, looks)| !looks && self.has_unsent(*user, list))
            .cloned()
            .collect();
        if !waiting.is_empty() && self.rng.chance(70) {
            shared = waiting;
        }
        let (owner, user, list, looks) = shared[self.rng.below(shared.len())].clone();
        let theirs: Vec<usize> = (0..self.devices.len())
            .filter(|d| self.devices[*d].person == owner)
            .collect();
        let d = theirs[self.rng.below(theirs.len())];
        let event = Sharing::SetRole {
            now: self.devices[d].phone.now(),
            list: list.clone(),
            user: self.accounts[user].user_id.clone(),
            role: if looks { Role::Editor } else { Role::Viewer },
        };
        let out = match self.sharing(d, &event) {
            None => "cut off".to_owned(),
            Some(Outcome::Failed(f)) => format!("failed: {}", f.code),
            Some(_) => "set".to_owned(),
        };
        let what = if looks { "change" } else { "only look" };
        self.count(&format!("flip to {what}: {out}"));
        self.say(
            d,
            &format!("flips a role in {} to {what}: {out}", short_id(&list)),
        );
    }

    /// Something about who is in a list.
    fn share(&mut self, d: usize, now: i64) {
        let person = self.devices[d].person;
        let other = (person + 1 + self.rng.below(self.accounts.len() - 1)) % self.accounts.len();
        let user = self.accounts[other].user_id.clone();
        let lists: Vec<String> = self.devices[d]
            .lists()
            .into_iter()
            .filter(|(_, inbox)| !inbox)
            .map(|(l, _)| l)
            .collect();
        if lists.is_empty() {
            return;
        }
        let list = lists[self.rng.below(lists.len())].clone();
        let (what, event) = match self.rng.below(100) {
            0..30 => (
                "invite",
                Sharing::Invite {
                    now,
                    list: list.clone(),
                    email: self.accounts[other].email.clone(),
                    role: Some(if self.rng.chance(20) {
                        Role::Viewer
                    } else {
                        Role::Editor
                    }),
                    trusted_fingerprint: None,
                },
            ),
            30..65 => {
                let outcome = self.sharing(d, &Sharing::ReceiveShares { now, ask: None });
                let Some(Outcome::Received { invitations, .. }) = outcome else {
                    return;
                };
                let Some(first) = invitations.first() else {
                    return;
                };
                let now = self.devices[d].phone.now();
                let share_id = first.share_id.clone();
                let accept = Sharing::Accept {
                    now,
                    share_id,
                    verified: false,
                    expected_fingerprint: None,
                    space_id: None,
                };
                self.log
                    .push(format!("  (to {})", short_id(&first.space_id)));
                ("accept", accept)
            }
            65..75 => (
                "role",
                Sharing::SetRole {
                    now,
                    list: list.clone(),
                    user,
                    role: if self.rng.chance(40) {
                        Role::Viewer
                    } else {
                        Role::Editor
                    },
                },
            ),
            75..83 => (
                "remove",
                Sharing::Remove {
                    now,
                    list: list.clone(),
                    user,
                },
            ),
            83..91 => (
                "hand over",
                Sharing::MakeOwner {
                    now,
                    list: list.clone(),
                    user,
                },
            ),
            _ => (
                "leave",
                Sharing::Leave {
                    now,
                    list: list.clone(),
                },
            ),
        };
        // Leaving takes the list's tasks off the device; that's no deletion.
        let out = self.sharing(d, &event);
        let short = match &out {
            None => "cut off".to_owned(),
            Some(Outcome::Failed(f)) => format!("failed: {}", f.code),
            Some(o) => format!("{o:?}")
                .split([' ', '{'])
                .next()
                .unwrap()
                .to_owned(),
        };
        self.count(&format!("{what}: {short}"));
        self.say(d, &format!("{what} {}: {short}", short_id(&list)));
    }

    /// A sharing action; its outcome, none when the app was killed during it.
    fn sharing(&mut self, d: usize, event: &Sharing) -> Option<Outcome> {
        if self.rng.chance(6) {
            let n = self.rng.below(20);
            self.devices[d].phone.kill_after = Some(n);
        }
        let out = self.devices[d].sharing(&self.server, event);
        self.revive(d);
        out
    }

    /// A sync, sometimes with an edit while it runs, sometimes cut off by the app's end.
    fn sync(&mut self, d: usize, picked: Option<(String, Item)>) {
        let now = self.devices[d].phone.now();
        let mut edit = None;
        if let Some((id, item)) = picked
            && self.rng.chance(35)
        {
            let title = self.new_title(&item);
            let at = self.rng.below(40);
            let now = self.devices[d].phone.now();
            let e = Self::write(&item.space, &id, now, json!({ "title": title }));
            self.devices[d].phone.meanwhile = Some((at, e));
            self.count("edit during a sync");
            edit = Some((id, item, title));
        }
        if self.rng.chance(if self.wide { 35 } else { 12 }) {
            let n = self.rng.below(60);
            self.devices[d].phone.kill_after = Some(n);
        }
        let done = self.devices[d].phone.done.len();
        self.devices[d]
            .phone
            .run(&self.server, Event::Sync(Sync::Sync { now }));
        self.revive(d);
        let ended = format!("{:?}", &self.devices[d].phone.done[done..]);
        let during = edit
            .as_ref()
            .map(|(_, i, t)| format!(", titling {} {t}", i.key));
        self.say(d, &format!("syncs{}: {ended}", during.unwrap_or_default()));
        self.count("sync");
        // The edit made meanwhile: noted if the device shows it (the task may have gone first).
        // One kept, its task moved on another device, may still be brought over to the copy.
        let Some((_, item, title)) = edit else {
            return;
        };
        let mut sure = true;
        let shown = items(&self.devices[d].records())
            .into_values()
            .find(|i| fields(&i.payload)["title"] == json!(title))
            .or_else(|| {
                sure = false;
                let rescued = self.devices[d].phone.store.get_meta("rescued").unwrap()?;
                let rescued: Vec<Value> = serde_json::from_str(&rescued).unwrap();
                rescued.iter().find_map(|r| {
                    let payload = r["payload"].as_object()?.clone();
                    (fields(&payload).get("title") == Some(&json!(title))).then(|| Item {
                        key: item.key.clone(),
                        space: r["spaceId"].as_str().unwrap_or_default().to_owned(),
                        payload,
                    })
                })
            });
        if let Some(now) = shown {
            let e = Edit {
                value: json!(title),
                stamp: time_of(&now.payload, "title"),
                seen: Some(fields(&item.payload)["title"].clone()),
                phone: d,
                sure: sure && self.may_write(self.devices[d].person, &now.space),
                viewed: false,
                space: now.space,
                pushed: false,
                occurrence: 0,
                held: BTreeSet::new(),
            };
            let task = self.tasks.entry(item.key).or_default();
            task.fields.entry("title").or_default().push(e);
        }
    }

    /// Everyone online, syncing until a whole round changes nothing.
    pub fn settle(&mut self) {
        for d in &mut self.devices {
            d.phone.offline = false;
            d.phone.full = 0;
            d.phone.faults.clear();
        }
        let mut last: Vec<Vec<_>> = Vec::new();
        for round in 0..12 {
            // The activity log's entries are held back a while (HISTORY_HOLD_MS).
            self.clock.advance(3_600_000);
            for d in 0..self.devices.len() {
                self.look_at_going();
                let d = &mut self.devices[d];
                let now = d.phone.now();
                d.phone
                    .sharing(&self.server, &Sharing::ReceiveShares { now, ask: None });
                let error = d.phone.sync(&self.server);
                if let Some(e) = error {
                    self.log.push(format!("{} settling: {e}", d.name));
                } else {
                    // As the apps do after each sync: a key that didn't reach a member (whoever
                    // changed it was cut off) goes to them again.
                    let now = d.phone.now();
                    let out = d.phone.sharing(&self.server, &Sharing::Refresh { now });
                    if watch_key().is_some() {
                        self.log.push(format!("  >> {} refreshed: {out:?}", d.name));
                    }
                }
            }
            self.sweep();
            let held: Vec<_> = self
                .devices
                .iter()
                .map(|d| {
                    d.records()
                        .into_iter()
                        .map(|(id, r)| (id, r.seq, r.dirty, r.payload))
                        .collect::<Vec<_>>()
                })
                .collect();
            if held == last {
                self.log.push(format!("settled after {round} rounds"));
                for d in &mut self.devices {
                    let Some(error) = d.phone.sync(&self.server) else {
                        continue;
                    };
                    let held: Vec<_> = d.records().into_values().filter(|r| r.dirty).collect();
                    let spaces = d.phone.store.get_meta("spaces").unwrap();
                    panic!(
                        "{} still can't sync: {error}\n{held:#?}\n{spaces:?}",
                        d.name
                    );
                }
                return;
            }
            // What goes on changing, for a run that doesn't end.
            if round > 7 {
                for (i, now) in held.iter().enumerate() {
                    let was = last.get(i).into_iter().flatten();
                    let was: BTreeMap<_, _> = was.map(|r| (&r.0, r)).collect();
                    for r in now.iter().filter(|r| was.get(&r.0) != Some(r)) {
                        let was = was.get(&r.0).map(|w| (w.1, w.2, json!(w.3).to_string()));
                        let name = &self.devices[i].name;
                        let (id, seq, dirty, p) = (&r.0, r.1, r.2, json!(r.3));
                        self.log.push(format!(
                            "round {round}: {name} has {id} seq {seq} dirty {dirty} {p}\n      was {was:?}"
                        ));
                    }
                }
            }
            last = held;
        }
        panic!("devices still changing after 12 rounds of syncs");
    }

    /// What has to hold once settled; each failure as a line.
    pub fn check(&mut self) -> Vec<String> {
        let mut problems = Vec::new();
        // Its first sync puts a device on its person's list of devices: the fresh ones' own entries,
        // which the others, settled before, haven't heard of.
        let listed = |d: &Device| -> BTreeSet<String> {
            let all = d.records().into_iter();
            all.filter(|(_, r)| r.payload.as_ref().is_some_and(|p| is(p, "device")))
                .map(|(id, _)| id)
                .collect()
        };
        let before: BTreeSet<String> = self.devices.iter().flat_map(listed).collect();
        let mut newly_listed = BTreeSet::new();
        for (person, account) in self.accounts.iter().enumerate() {
            let name = format!("fresh-{person}");
            let mut fresh = sign_in(&self.server, account, person, &name, &self.clock);
            for _ in 0..3 {
                let error = fresh.phone.sync(&self.server);
                assert_eq!(error, None, "{name}: sync failed");
            }
            let own: Vec<_> = listed(&fresh).difference(&before).cloned().collect();
            assert_eq!(own.len(), 1, "{name} lists itself: {own:?}");
            newly_listed.extend(own);
            self.devices.push(fresh);
        }
        let held: Vec<_> = self.devices.iter().map(Device::records).collect();
        // What someone wrote in a list before they heard they may only view it stays theirs, on
        // that device.
        let watched: Vec<_> = self.devices.iter().map(Device::watched).collect();
        let mut stuck: BTreeSet<String> = held
            .iter()
            .zip(&watched)
            .flat_map(|(records, w)| {
                records
                    .values()
                    .filter(|r| r.dirty && w.contains(&r.space_id))
            })
            .map(|r| r.id.clone())
            .collect();
        // So does a task moved there: its original stays until the copy can be pushed.
        for d in &self.devices {
            let queue = d.phone.store.get_meta("purges").unwrap();
            let queue: Vec<Value> = queue.map_or(vec![], |q| serde_json::from_str(&q).unwrap());
            wait_for_copies(&mut stuck, &queue);
        }
        if !stuck.is_empty() {
            self.log
                .push(format!("written where one may only view: {stuck:?}"));
        }
        // Taken out by one of the owner's devices and invited again by another that hadn't heard
        // of it and whose clock is behind: the list goes on saying they're out, though the server
        // has them in it, and nobody gives them its next key until they're taken out and invited
        // again. Nothing is lost, and nobody reads more than they should.
        let served = self.members();
        let turned_away: BTreeSet<(String, String)> = held
            .iter()
            .flat_map(BTreeMap::values)
            .filter_map(|r| {
                let f = fields(r.payload.as_ref().filter(|p| is(p, "member"))?);
                let user = f.get("user")?.as_str()?.to_owned();
                (f.get("removed") == Some(&json!(true))).then(|| (user, r.space_id.clone()))
            })
            .filter(|out| served.contains(out))
            .collect();
        if !turned_away.is_empty() {
            self.log
                .push(format!("taken out, and invited again: {turned_away:?}"));
        }
        let away = |i: usize, space: &str| {
            let user = &self.accounts[self.devices[i].person].user_id;
            turned_away.contains(&(user.clone(), space.to_owned()))
        };
        // The activity log is each device's to trim.
        let shown = |i: usize, space: Option<&str>| -> BTreeMap<&String, &Obj> {
            held[i]
                .iter()
                .filter(|(_, r)| space.map_or(!away(i, &r.space_id), |s| r.space_id == s))
                .filter_map(|(id, r)| Some((id, r.payload.as_ref()?)))
                .filter(|(id, p)| !is(p, "log") && !stuck.contains(*id))
                .filter(|(id, _)| !newly_listed.contains(*id))
                .collect()
        };
        for (i, records) in held.iter().enumerate() {
            for r in records.values() {
                let short = &self.devices[i].name;
                if r.dirty && !stuck.contains(&r.id) && !away(i, &r.space_id) {
                    let p = r.payload.as_ref().map(|p| json!(p).to_string());
                    problems.push(format!("{short}: {} is still to push: {p:?}", r.id));
                }
                if (r.payload.is_none() || r.pending.is_some()) && !away(i, &r.space_id) {
                    problems.push(format!("{short}: {} can't be opened", r.id));
                }
            }
            for j in 0..i {
                let same = self.devices[i].person == self.devices[j].person;
                let spaces = |k: usize| -> BTreeSet<&str> {
                    held[k].values().map(|r| r.space_id.as_str()).collect()
                };
                let both = spaces(i);
                let mut pairs = Vec::new();
                if same {
                    pairs.push(None);
                } else {
                    let shared = both.intersection(&spaces(j)).copied().collect::<Vec<_>>();
                    let shared = shared.into_iter().filter(|s| !away(i, s) && !away(j, s));
                    pairs.extend(shared.map(Some));
                }
                for space in pairs {
                    let (a, b) = (shown(i, space), shown(j, space));
                    let ids: BTreeSet<_> = a.keys().chain(b.keys()).copied().collect();
                    for id in ids {
                        if a.get(id) != b.get(id) {
                            problems.push(format!(
                                "{} and {} differ on {id}:\n    {:?}\n    {:?}",
                                self.devices[i].name,
                                self.devices[j].name,
                                a.get(id).map(|p| json!(p).to_string()),
                                b.get(id).map(|p| json!(p).to_string())
                            ));
                        }
                    }
                }
            }
        }
        let everything: BTreeMap<String, LocalRecord> =
            held.iter()
                .flatten()
                .fold(BTreeMap::new(), |mut all, (id, r)| {
                    all.entry(id.clone()).or_insert_with(|| r.clone());
                    all
                });
        let mut kept: String = self
            .devices
            .iter()
            .filter_map(|d| d.phone.store.get_meta("rescued").unwrap())
            .collect();
        // What such a member changed waits on their device for the list's next key.
        for (i, records) in held.iter().enumerate() {
            let waits = |r: &&LocalRecord| r.dirty && away(i, &r.space_id);
            for r in records.values().filter(waits) {
                kept += &json!(r.payload).to_string();
            }
        }
        let drafts: BTreeSet<String> = self
            .devices
            .iter()
            .filter_map(|d| d.phone.store.get_meta("rescued").unwrap())
            .flat_map(|q| serde_json::from_str::<Vec<Value>>(&q).unwrap())
            .filter(|r| r["partial"] != true && r["payload"]["type"] == "item")
            .map(|r| r["id"].as_str().unwrap().to_owned())
            .collect();
        let live = items(&everything);
        let comments: Vec<(&str, String, Obj)> = everything
            .values()
            .filter_map(|r| {
                let f = fields(r.payload.as_ref().filter(|p| is(p, "comment"))?);
                let on = live.get(f["item"].as_str()?)?.key.as_str();
                Some((on, comment_key(f["body"].as_str()?), f))
            })
            .collect();
        // One written before its writer knew the task had moved, where everyone in the task's new
        // list may only view: it waits there, and is brought along once somebody may.
        let left_behind: Vec<(Value, &str, String, Obj)> = everything
            .values()
            .filter_map(|r| {
                let f = fields(r.payload.as_ref().filter(|p| is(p, "comment"))?);
                let on = f["item"].clone();
                if live.contains_key(on.as_str()?) {
                    return None;
                }
                Some((on, r.space_id.as_str(), comment_key(f["body"].as_str()?), f))
            })
            .collect();
        // What the tasks there were before they were moved.
        let named: Vec<Value> = live
            .values()
            .filter_map(|i| fields(&i.payload).get("formerIds")?.as_array().cloned())
            .flatten()
            .collect();
        let members = self.members();
        let in_both = |from: &str, to: &str| {
            self.accounts.iter().any(|a| {
                let may = |s: &str| members.contains(&(a.user_id.clone(), s.to_owned()));
                may(from) && may(to)
            })
        };
        // What a new sign-in of either person shows.
        let served: BTreeSet<String> = held[held.len() - self.accounts.len()..]
            .iter()
            .flat_map(|records| items(records).into_values().map(|i| i.key))
            .collect();
        let mut counted = Vec::new();
        // The server lets only a list's owner delete it: else it came back, with all its tasks.
        let gone = self.gone_lists();
        let went: BTreeSet<&String> = self
            .lists_purged
            .iter()
            .filter(|(l, _)| gone.contains(l))
            .flat_map(|(_, going)| going.values())
            .collect();
        for (key, t) in &self.tasks {
            let before = problems.len();
            if t.purged {
                counted.push("purged");
                continue;
            }
            let copies: Vec<&Item> = live.values().filter(|i| i.key == *key).collect();
            if went.contains(key) && copies.is_empty() {
                counted.push("went with its list");
                continue;
            }
            // One copy deleted for good, and the others went with their lists.
            if copies.is_empty() && !t.others.is_empty() && t.others.is_subset(&gone) {
                counted.push("its copies deleted for good and gone with their lists");
                continue;
            }
            // One in two lists loses what was written in the list that went: it may still be
            // there, but needn't. In both after a move cut off, or as the server hadn't heard of
            // the move out of it.
            let split = t.cut || went.contains(key);
            let there = |edits: &[Edit], comment: Option<&str>| -> Vec<Edit> {
                let went = |e: &Edit| {
                    let own = BTreeSet::from([e.space.clone()]);
                    let held = if e.held.is_empty() { &own } else { &e.held };
                    let there =
                        |l: &String| self.left_there.get(l).is_some_and(|k| k.contains(key));
                    // A comment that got there on its own, after its task had left.
                    let alone = |l: &String| {
                        let there = self.left_there.get(l);
                        e.pushed && there.is_some_and(|k| comment.is_some_and(|c| k.contains(c)))
                    };
                    held.iter().all(|l| gone.contains(l))
                        && (split || held.iter().any(|l| there(l) || alone(l)))
                };
                // An earlier one may have given way to it before it went.
                let last = edits.iter().filter(|e| went(e)).map(|e| &e.stamp).max();
                let edits = edits.iter().cloned();
                edits
                    .map(|e| Edit {
                        sure: e.sure
                            && !went(&e)
                            && !self.let_go.contains(&e.stamp)
                            && last.is_none_or(|l| e.stamp > *l),
                        ..e
                    })
                    .collect()
            };
            for (name, e) in unsent_of_viewers(t) {
                counted.push(UNSENT);
                if !kept.contains(&e.stamp) {
                    problems.push(format!(
                        "{key}: {name} is in no draft of its writer ({e:?})"
                    ));
                }
            }
            let kept_on = |e: &Edit| e.sure && !self.let_go.contains(&e.stamp);
            let sure = t.fields.values().flatten().any(kept_on);
            if copies.is_empty() {
                if sure && !kept.contains(&format!("\"{} #", key.split('@').next().unwrap())) {
                    problems.push(format!("{key} is gone, and nobody deleted it for good"));
                }
                counted.push(if sure {
                    "gone, kept as a draft"
                } else {
                    "gone with access"
                });
                continue;
            }
            let reached = t.fields.values().flatten().any(|e| e.sure && e.pushed);
            // Moved into a list its mover may only view, it waits on that device; and the list it
            // was in went for good before the move got to the server.
            let waits = live
                .iter()
                .filter(|(_, i)| i.key == *key)
                .all(|(id, _)| stuck.contains(id))
                && t.left.iter().any(|(_, l)| gone.contains(l));
            if reached && !served.contains(key) && !waits {
                problems.push(format!(
                    "{key} was on the server, and is only on one device now"
                ));
            }
            if copies.len() > 1 {
                counted.push("in two lists");
                // A day ticked on two devices, of which one had moved the task: each has its copy.
                let base = key.split_once('@').and_then(|(b, _)| self.tasks.get(b));
                // One moved out of a list its mover could no longer write in stays there too, and
                // one moved into a list its mover may only view stays until that changes, or for
                // good if the mover lost that list before they knew the copy had arrived. A
                // subtask can be moved by itself while another device takes it along after its
                // parent: that copy's ID is worked out from the old one (UUID version 8).
                let stays = t.left.iter().any(|l| self.shut_out.contains(l))
                    || live
                        .iter()
                        .any(|(id, i)| i.key == *key && stuck.contains(id));
                let along = live
                    .iter()
                    .filter(|(id, i)| i.key == *key && id.as_bytes()[14] == b'8');
                let moves = t.moves + along.count();
                if t.cut {
                    counted.push("in two lists, a move of it cut off");
                }
                if moves < 2 && !stays && !split && base.is_none_or(|b| b.moves == 0) {
                    problems.push(format!("{key} is there {} times", copies.len()));
                }
            }
            // What was written to the copy that was deleted for good went with it.
            let gone_in =
                |(l, keys): (&String, &BTreeSet<String>)| gone.contains(l) && keys.contains(key);
            if t.fewer || self.moved_in.iter().any(gone_in) {
                counted.push("one of its copies deleted for good");
                continue;
            }
            for (field, edits) in &t.fields {
                let has = |v: &Value| {
                    copies
                        .iter()
                        .any(|i| fields(&i.payload).get(*field).unwrap_or(&Value::Null) == v)
                };
                // A date given on a device that was behind gives way to the task that had moved on
                // further, even when it's newer
                // (docs/decisions/a-stale-device-s-move-on-doesn-t-take-a-repeating-task-back.md).
                let on = copies.iter().map(|i| occurrence(&i.payload)).min();
                // Whatever went with a list, it's still a value somebody gave it, or what one was
                // written over. (The record of a day done has what its repeating task had.)
                let any = |e: &Edit| has(&e.value) || e.seen.as_ref().is_some_and(&has);
                if !key.contains('@') && !edits.is_empty() && !edits.iter().any(any) {
                    problems.push(format!("{key}: nobody gave it the {field} it has"));
                }
                let edits: Vec<Edit> = there(edits, None)
                    .iter()
                    .filter(|e| *field != "start" || on.is_none_or(|on| e.occurrence >= on))
                    .cloned()
                    .collect();
                missing(&mut problems, key, field, &edits, t.moves, &has, &kept);
            }
            for (name, edits) in &t.comments {
                let (comment, field) = name.split_once(' ').unwrap();
                let reads = |c: &str, f: &Obj, v: &Value| {
                    c == comment && f.get(field).unwrap_or(&Value::Null) == v
                };
                let has = |v: &Value| {
                    comments
                        .iter()
                        .any(|(on, c, f)| on == key && reads(c, f, v))
                        || left_behind.iter().any(|(on, space, c, f)| {
                            reads(c, f, v)
                                && copies.iter().any(|i| {
                                    fields(&i.payload)
                                        .get("formerIds")
                                        .and_then(Value::as_array)
                                        .is_some_and(|ids| ids.contains(on))
                                        && !in_both(space, &i.space)
                                })
                        })
                        // Its task is a draft: it shows there, and comes back with it.
                        || left_behind.iter().any(|(on, _, c, f)| {
                            reads(c, f, v) && drafts.contains(on.as_str().unwrap())
                        })
                        // In two lists: written on the one that went on into a list deleted for
                        // good. It has nowhere to go, as long as no task that's left was that one.
                        || went.contains(key)
                            && left_behind
                                .iter()
                                .any(|(on, _, c, f)| reads(c, f, v) && !named.contains(on))
                };
                missing(
                    &mut problems,
                    key,
                    name,
                    &there(edits, Some(comment)),
                    1,
                    &has,
                    &kept,
                );
            }
            for (name, edits) in &t.lines {
                let has = |v: &Value| {
                    let text = v.as_str().unwrap();
                    // A draft has a line of the notes under the time of their last one.
                    if text.starts_with('n') && kept.contains(text) {
                        return true;
                    }
                    // One deleted from the checklist (which nobody does here) has to be in the notes.
                    copies.iter().any(|i| {
                        let f = fields(&i.payload);
                        let checklist = f.get("checklist").and_then(Value::as_object);
                        let live = |l: &Value| {
                            l["fields"]["text"] == *v && l["fields"]["deletedAt"].is_null()
                        };
                        notes_of(&f).any(|l| l == text)
                            || checklist.is_some_and(|c| c.values().any(live))
                    })
                };
                missing(
                    &mut problems,
                    key,
                    name,
                    &there(edits, None),
                    1,
                    &has,
                    &kept,
                );
            }
            if problems.len() > before {
                for (id, r) in &everything {
                    let p = r.payload.as_ref();
                    let its = p.filter(|p| is(p, "item")).and_then(key_of);
                    let on = p
                        .filter(|p| is(p, "comment"))
                        .map(|p| fields(p)["item"].clone());
                    let on = on.map(|i| live.get(i.as_str().unwrap()).map(|i| i.key.clone()));
                    if its.as_ref() == Some(key) || on.is_some_and(|k| k.is_none_or(|k| k == *key))
                    {
                        let space = short_id(&r.space_id);
                        self.log
                            .push(format!("{key} is {id} in {space}: {}", json!(p)));
                    }
                }
                for e in &t.comments {
                    self.log.push(format!("{key}: {e:?}"));
                }
                for e in &t.fields {
                    self.log.push(format!("{key}: {e:?}"));
                }
            }
        }
        for c in counted {
            self.count(c);
        }
        for d in &self.devices {
            for w in &d.phone.warnings {
                self.log.push(format!("{} warned: {w}", d.name));
            }
        }
        problems
    }
}

/// Adds to `stuck` (the records that can't be pushed) the originals whose purge in `queue` waits
/// for a copy among them, and those that wait for these in turn: a task moved twice before it
/// synced has its first original wait for the first copy, and that one for the second (AfgZ1ESQ).
fn wait_for_copies(stuck: &mut BTreeSet<String>, queue: &[Value]) {
    loop {
        let before = stuck.len();
        for p in queue {
            let copies = p["copies"].as_array().into_iter().flatten();
            if copies.filter_map(Value::as_str).any(|c| stuck.contains(c)) {
                stuck.insert(p["id"].as_str().unwrap().to_owned());
            }
        }
        if stuck.len() == before {
            return;
        }
    }
}

/// Whether an edit is still to be sent from this device's record of the task (`dirty`). `pushed`
/// alone can be behind: in [`Run::settle`] it's noted once every device has synced (else after each
/// step), and by then another one may have brought the edit to the task's copy and purged this
/// record (95QL04hV).
fn waits_there(e: &Edit, device: usize, dirty: bool) -> bool {
    !e.pushed && dirty && device == e.phone
}

/// Whether `p` holds a value of the time `stamp`.
fn has_stamp(p: &Obj, stamp: &str) -> bool {
    Value::Object(p.clone()).to_string().contains(stamp)
}

/// Whether the value `v` is somewhere in `p`.
fn has_value(p: &Obj, v: &Value) -> bool {
    p.values().any(|x| x == v || holds_value(x, v))
}

fn holds_value(x: &Value, v: &Value) -> bool {
    match x {
        Value::Object(o) => has_value(o, v),
        Value::Array(a) => a.iter().any(|x| x == v || holds_value(x, v)),
        _ => false,
    }
}

/// Whether `p` holds what `e` wrote: its time alone doesn't say so, as what's brought over to a
/// moved task is stamped after the copy's newest value, maybe as the next change here. A line of the notes or the checklist is told by its text,
/// which no other has: brought to another copy of the task, its notes get a new time.
fn has_edit(p: &Obj, e: &Edit) -> bool {
    let line = e.value.as_str().filter(|_| is(p, "item"));
    let f = fields(p);
    let holds = has_stamp(p, &e.stamp) && (e.value.is_null() || has_value(p, &e.value));
    holds || line.is_some_and(|line| notes_of(&f).any(|l| l == line))
}

/// The last changes of a task that hadn't left their device when their user was made one who can
/// only look, by what they changed.
fn unsent_of_viewers(t: &Task) -> Vec<(String, &Edit)> {
    let fields = t.fields.iter().map(|(name, e)| ((*name).to_owned(), e));
    let comments = t.comments.iter().map(|(name, e)| (name.clone(), e));
    let last = |edits: &[Edit], e: &Edit| {
        !edits
            .iter()
            .any(|o| o.phone == e.phone && o.stamp > e.stamp)
    };
    fields
        .chain(comments)
        .flat_map(|(name, edits)| {
            edits
                .iter()
                .filter(|e| e.viewed && !e.pushed && last(edits, e))
                .map(move |e| (name.clone(), e))
        })
        .collect()
}

/// A problem when what's there now of something given `edits` is none of what may be: the last
/// one by its time for a task never moved; else one nobody replaced having seen it.
fn missing(
    problems: &mut Vec<String>,
    key: &str,
    name: &str,
    edits: &[Edit],
    moves: usize,
    has: &dyn Fn(&Value) -> bool,
    kept: &str,
) {
    let Some(last) = edits
        .iter()
        .filter(|e| e.sure)
        .max_by(|a, b| a.stamp.cmp(&b.stamp))
    else {
        return;
    };
    let fine = if moves == 0 {
        edits
            .iter()
            .filter(|e| e.stamp >= last.stamp)
            .any(|e| has(&e.value))
    } else {
        edits.iter().any(|e| {
            has(&e.value)
                && !edits
                    .iter()
                    .any(|o| o.sure && o.stamp > e.stamp && o.seen.as_ref() == Some(&e.value))
        })
    };
    // Kept as a draft when the task went where its writer can't follow: this one, or what the same
    // device wrote over it before it synced.
    let over = |e: &Edit| e.phone == last.phone && e.seen.as_ref() == Some(&last.value);
    let in_draft = kept.contains(&last.stamp)
        || edits
            .iter()
            .any(|e| e.stamp > last.stamp && over(e) && kept.contains(&e.stamp));
    if !fine && !in_draft {
        problems.push(format!("{key}: lost {name} = {} ({last:?})", last.value));
    }
}

/// The first original waits for a copy that itself waits, whatever the queue's order.
#[test]
fn a_task_moved_twice_waits_for_its_last_copy() {
    let mut queue = vec![
        json!({ "id": "first", "copies": ["second"] }),
        json!({ "id": "second", "copies": ["third"] }),
        json!({ "id": "moved elsewhere", "copies": ["there"] }),
        json!({ "id": "deleted for good" }),
    ];
    let waiting = BTreeSet::from(["first", "second", "third"].map(str::to_owned));
    for _ in 0..2 {
        let mut stuck = BTreeSet::from(["third".to_owned()]);
        wait_for_copies(&mut stuck, &queue);
        assert_eq!(stuck, waiting);
        queue.reverse();
    }
}

/// Sent but not noted as sent yet, an edit isn't held by the device that made it.
#[test]
fn an_edit_that_was_sent_waits_nowhere() {
    let mut e = Edit {
        value: json!(3),
        stamp: String::new(),
        seen: None,
        phone: 1,
        space: String::new(),
        pushed: false,
        sure: true,
        viewed: false,
        occurrence: 0,
        held: BTreeSet::new(),
    };
    assert!(waits_there(&e, 1, true));
    assert!(!waits_there(&e, 1, false));
    assert!(!waits_there(&e, 2, true));
    e.pushed = true;
    assert!(!waits_there(&e, 1, true));
}
