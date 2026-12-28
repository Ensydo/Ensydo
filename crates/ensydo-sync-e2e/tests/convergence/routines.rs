//! The third generator: whole apps ([`Phone`]) of two people with two devices each, on routines of
//! their own and in two lists they share. Routines are made, renamed, checked in (the same days
//! again, days of another year) and moved between the lists and in and out of Only me; devices
//! go offline, their clocks are off by up to an hour, the app is killed in the middle of
//! something, requests fail, get lost or arrive twice, and the user checks in while a sync runs.
//! Then everyone syncs until nothing changes, and
//! - all devices of a person, and a fresh sign-in, hold the same routines; so do both in a list;
//! - each user's last check-in of every day is in a routine that's still there (AfgZ1ESQ). What an
//!   action changed is read from the device's store before and after it;
//! - no check-ins are left without their routine, and none are kept waiting for one, except
//!   another member's that a move out to Only me didn't know: they stay in the list;
//! - nobody's check-ins of a routine only ever their own are in a list.
//!
//! What may be missing: the others' check-ins once somebody took the routine out to Only me (theirs
//! alone go along). Two devices that moved a routine at once leave two of it: the check-in may be
//! in either.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_core::Event;
use ensydo_core::features::lists::Event as Lists;
use ensydo_core::features::routine::{Event as Routine, Tap};
use ensydo_core::features::sharing::{Event as Sharing, Outcome, Role};
use ensydo_core::features::sync::Event as Sync;
use ensydo_kernel::merge::{Obj, time_of};
use ensydo_kernel::sync::engine::RecordRef;
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};

use super::Rng;
use super::common::{Account, Clock, Fault, Server, replay_randomness};
use super::lists::{Device, fields, is, sign_in, watch_key};

type Records = BTreeMap<String, LocalRecord>;

/// A value an action gave something.
#[derive(Debug, Clone)]
struct Edit {
    value: Value,
    /// Its time (HLC).
    stamp: String,
    device: usize,
    #[expect(dead_code, reason = "shown in what a failed run says")]
    step: usize,
}

/// A move of a routine, which makes a copy with another ID.
struct Move {
    from: String,
    to: Vec<String>,
    /// Who took it out to Only me, if that's where it went.
    out: Option<String>,
    /// The check-ins the device had then (each day with its times).
    known: BTreeSet<String>,
}

pub struct Run {
    server: Server,
    clock: Clock,
    rng: Rng,
    accounts: Vec<Account>,
    devices: Vec<Device>,
    shared: Vec<String>,
    /// The last check-in by routine (its name's first word), user and day.
    days: BTreeMap<(String, String, String), Edit>,
    names: BTreeMap<String, Edit>,
    /// Who took a routine out to Only me.
    taken: BTreeSet<(String, String)>,
    moves: Vec<Move>,
    /// The routines that were in a list once.
    listed: BTreeSet<String>,
    /// Which routine an ID belongs to (it gets a new one with every move).
    keys: BTreeMap<String, String>,
    tokens: usize,
    step: usize,
    /// What [`Run::watch`] logged last, by device.
    watched: BTreeMap<usize, String>,
    pub log: Vec<String>,
    pub counts: BTreeMap<String, usize>,
}

/// The routine a name belongs to (`H3 #12`: `H3`).
fn key_of(p: &Obj) -> Option<String> {
    let name = fields(p);
    let name = name.get("name")?.as_str()?;
    Some(name.split(' ').next()?.to_owned())
}

/// The routines on a device: ID, name's key, space, payload.
fn routines(records: &Records) -> Vec<(String, String, String, Obj)> {
    records
        .values()
        .filter_map(|r| {
            let p = r.payload.as_ref().filter(|p| is(p, "habit"))?;
            Some((r.id.clone(), key_of(p)?, r.space_id.clone(), p.clone()))
        })
        .collect()
}

/// Every day of the check-ins of routines that are here, by routine, user and day.
fn days(records: &Records) -> BTreeMap<(String, String, String, String), (Value, String)> {
    let here: BTreeMap<String, String> = routines(records)
        .into_iter()
        .map(|(id, key, ..)| (id, key))
        .collect();
    let mut all = BTreeMap::new();
    for p in records.values().filter_map(|r| r.payload.as_ref()) {
        if !is(p, "habitLog") {
            continue;
        }
        let f = fields(p);
        let (Some(id), Some(user)) = (f["habit"].as_str(), f["user"].as_str()) else {
            continue;
        };
        let Some(key) = here.get(id) else { continue };
        for (date, day) in f["days"].as_object().into_iter().flatten() {
            let day = day.as_object().unwrap();
            let count = fields(day).get("count").cloned().unwrap_or(json!(0));
            let at = (key.clone(), user.to_owned(), date.clone(), id.to_owned());
            all.insert(at, (count, time_of(day, "count")));
        }
    }
    all
}

/// The days of a log, each with whose it is and all its times.
fn log_days(log: &Obj) -> Vec<String> {
    let f = fields(log);
    let days = f["days"].as_object().into_iter().flatten();
    days.map(|(date, day)| json!([f["user"], date, day]).to_string())
        .collect()
}

impl Run {
    pub fn new(seed: u64) -> Option<Self> {
        let server = Server::start_discoverable()?;
        replay_randomness(seed);
        let clock = Clock::new();
        let mut rng = Rng(seed ^ 0x4ab1_7500);
        let (mut accounts, mut devices, mut log) = (Vec::new(), Vec::new(), Vec::new());
        for (person, name) in ["ana", "bob"].into_iter().enumerate() {
            let account = server.sign_up(name);
            for i in 0..2 {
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
            shared: Vec::new(),
            days: BTreeMap::new(),
            names: BTreeMap::new(),
            taken: BTreeSet::new(),
            moves: Vec::new(),
            listed: BTreeSet::new(),
            keys: BTreeMap::new(),
            tokens: 0,
            step: 0,
            watched: BTreeMap::new(),
            log,
            counts: BTreeMap::new(),
        };
        run.share_two_lists();
        Some(run)
    }

    /// Ana makes two lists, and Bob joins them.
    fn share_two_lists(&mut self) {
        let before: BTreeSet<String> = self.devices[0].lists().into_iter().map(|l| l.0).collect();
        for name in ["Home", "Flat"] {
            let now = self.devices[0].phone.now();
            let create = Lists::Create {
                now,
                name: name.into(),
                icon: None,
                color: None,
                board: false,
                template: None,
                into: None,
                for_routine: false,
            };
            self.devices[0]
                .phone
                .run(&self.server, Event::Lists(create));
        }
        assert_eq!(self.devices[0].phone.sync(&self.server), None);
        let lists = self.devices[0].lists().into_iter().map(|l| l.0);
        self.shared = lists.filter(|l| !before.contains(l)).collect();
        for list in self.shared.clone() {
            let ana = &mut self.devices[0];
            let invite = Sharing::Invite {
                now: ana.phone.now(),
                list,
                email: self.accounts[1].email.clone(),
                role: Some(Role::Editor),
                trusted_fingerprint: None,
            };
            let out = ana.sharing(&self.server, &invite);
            assert!(matches!(out, Some(Outcome::Invited { .. })), "{out:?}");
            let bob = &mut self.devices[2];
            let now = bob.phone.now();
            let out = bob.sharing(&self.server, &Sharing::ReceiveShares { now, ask: None });
            let Some(Outcome::Received { invitations, .. }) = out else {
                panic!("no invitations: {out:?}")
            };
            let accept = Sharing::Accept {
                now: bob.phone.now(),
                share_id: invitations[0].share_id.clone(),
                verified: false,
                expected_fingerprint: None,
                space_id: None,
            };
            let out = bob.sharing(&self.server, &accept);
            assert!(matches!(out, Some(Outcome::Joined { .. })), "{out:?}");
        }
        for _ in 0..2 {
            for d in &mut self.devices {
                assert_eq!(d.phone.sync(&self.server), None);
            }
        }
    }

    fn say(&mut self, d: usize, what: &str) {
        let name = &self.devices[d].name;
        self.log.push(format!("{}: {name} {what}", self.step));
    }

    fn count(&mut self, what: &str) {
        *self.counts.entry(what.to_owned()).or_default() += 1;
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

    /// Runs an event, sometimes cut off by the app's end, and notes what it changed.
    fn act(&mut self, d: usize, event: Event, what: &str) {
        let moving = matches!(event, Event::Routine(Routine::Move { .. }));
        let mut end = None;
        if self.rng.chance(if moving { 25 } else { 5 }) {
            end = Some(self.rng.below(if moving { 40 } else { 10 }));
        }
        self.act_until(d, event, what, end);
    }

    /// Runs an event, cut off by the app's end after `end` of its steps, and notes what it
    /// changed. Whether it was cut off.
    fn act_until(&mut self, d: usize, event: Event, what: &str, end: Option<usize>) -> bool {
        self.say(d, what);
        let before = self.devices[d].records();
        let moving = matches!(event, Event::Routine(Routine::Move { .. }));
        self.devices[d].phone.kill_after = end;
        self.devices[d].phone.run(&self.server, event);
        let cut = self.devices[d].phone.killed;
        self.revive(d);
        for (id, key, ..) in routines(&self.devices[d].records()) {
            self.keys.insert(id, key);
        }
        // A move only copies what was written before.
        if !moving {
            self.note(d, &before);
        }
        cut
    }

    /// Moves of a routine cut off by the app's end after every one of their steps, and then used
    /// wherever it's still shown: under its old ID too, where the move got no further.
    pub fn cut_off_every_move(&mut self) {
        for synced in [false, true] {
            for end in 0.. {
                self.step += 1;
                self.clock.advance(60_000);
                self.devices[0].phone.offline = !synced;
                // The making may be cut off as well: then another one is made.
                let (made, id) = loop {
                    let now = self.devices[0].phone.now();
                    self.make(0, now, None, "each");
                    let made = format!("H{}", self.tokens);
                    let here = routines(&self.devices[0].records());
                    if let Some((id, ..)) = here.into_iter().find(|(_, key, ..)| *key == made) {
                        break (made, id);
                    }
                };
                self.use_all(&made, 1);
                if synced {
                    assert_eq!(self.devices[0].phone.sync(&self.server), None);
                }
                self.listed.insert(made.clone());
                let e = Routine::Move {
                    id,
                    list: Some(self.shared[0].clone()),
                    mode: "each".into(),
                    now: self.devices[0].phone.now(),
                };
                let what = format!("moves {made}, cut off after {end}");
                let cut = self.act_until(0, Event::Routine(e), &what, Some(end));
                self.use_all(&made, 2);
                self.watch();
                self.devices[0].phone.offline = false;
                self.devices[0].phone.sync(&self.server);
                self.watch();
                if !cut {
                    break;
                }
            }
        }
    }

    /// Checks in a routine wherever the first device has it, each time on another day.
    fn use_all(&mut self, key: &str, month: usize) {
        let here = routines(&self.devices[0].records());
        let its = here.into_iter().filter(|(_, k, ..)| k == key);
        for (day, (id, ..)) in its.enumerate() {
            self.clock.advance(1000);
            let date = format!("2026-{month:02}-{:02}", day + 1);
            let e = Routine::Checkin {
                id,
                date: date.clone(),
                now: self.devices[0].phone.now(),
                tap: Tap::Set { count: 3.into() },
            };
            let what = format!("checks in {key} on {date}");
            self.act_until(0, Event::Routine(e), &what, None);
        }
    }

    /// What the device's user changed since `before`.
    fn note(&mut self, d: usize, before: &Records) {
        let after = self.devices[d].records();
        let me = self.accounts[self.devices[d].person].user_id.clone();
        let had = days(before);
        for (at, (value, stamp)) in days(&after) {
            let new = had.get(&at).is_none_or(|(_, was)| *was < stamp);
            let (key, user, date, _) = at;
            if !new || user != me {
                continue;
            }
            let last = self.days.get(&(key.clone(), user.clone(), date.clone()));
            if last.is_none_or(|e| e.stamp < stamp) {
                let e = Edit {
                    value,
                    stamp,
                    device: d,
                    step: self.step,
                };
                self.days.insert((key, user, date), e);
            }
        }
        let had: BTreeMap<_, _> = routines(before)
            .into_iter()
            .map(|(id, _, _, p)| (id, time_of(&p, "name")))
            .collect();
        for (id, key, space, p) in routines(&after) {
            if self.shared.contains(&space) {
                self.listed.insert(key.clone());
            }
            let stamp = time_of(&p, "name");
            let new = had.get(&id).is_none_or(|was| *was < stamp);
            // One brought over from the routine it was before a move has a new time: which of two
            // is the later one goes by when they were written.
            let brought = fields(&p).get("broughtAt").map(|b| b["name"].clone());
            let brought = brought.unwrap_or_default();
            let stamp = match brought["fields"]["at"].as_str() {
                Some(at) if brought["t"] == stamp.as_str() => at.to_owned(),
                _ => stamp,
            };
            if new && self.names.get(&key).is_none_or(|e| e.stamp < stamp) {
                let e = Edit {
                    value: fields(&p)["name"].clone(),
                    stamp,
                    device: d,
                    step: self.step,
                };
                self.names.insert(key, e);
            }
        }
    }

    /// A check-in of some routine here: one of a few days, so that they meet.
    fn checkin(&mut self, d: usize, now: i64) -> Option<(Event, String)> {
        let here = routines(&self.devices[d].records());
        if here.is_empty() {
            return None;
        }
        let (id, key, ..) = here[self.rng.below(here.len())].clone();
        let year = if self.rng.chance(20) { 2025 } else { 2026 };
        let date = format!("{year}-03-{:02}", 1 + self.rng.below(6));
        let count = u32::try_from(self.rng.below(9)).unwrap();
        let what = format!("checks in {key} on {date}: {count}");
        let tap = Tap::Set {
            count: count.into(),
        };
        let e = Routine::Checkin { id, date, now, tap };
        Some((Event::Routine(e), what))
    }

    /// Follows one routine (`ENSYDO_E2E_WATCH=H5`), its check-ins and habitPrefs: logs how each
    /// device holds them when that changed.
    fn watch(&mut self) {
        let Some(key) = watch_key() else {
            return;
        };
        for d in 0..self.devices.len() {
            let held = self.devices[d].records();
            let now = self.devices[d].holds(&held, &key, |_, p| {
                let of = |id: &str| self.keys.get(id);
                let its = match p["type"].as_str() {
                    Some("habit") => key_of(p),
                    Some("habitLog" | "habitPrefs") => {
                        fields(p)["habit"].as_str().and_then(of).cloned()
                    }
                    _ => None,
                };
                its.as_ref() == Some(&key)
            });
            if self.watched.get(&d) != Some(&now) {
                let name = &self.devices[d].name;
                self.log.push(format!("  >> {key} on {name}:\n      {now}"));
                self.watched.insert(d, now);
            }
        }
    }

    pub fn step(&mut self, i: usize) {
        self.random_step(i);
        self.watch();
    }

    fn random_step(&mut self, i: usize) {
        self.step = i;
        self.clock
            .advance(1 + i64::try_from(self.rng.below(3000)).unwrap());
        let d = self.rng.below(self.devices.len());
        let now = self.devices[d].phone.now();
        let here = routines(&self.devices[d].records());
        let picked = (!here.is_empty()).then(|| here[self.rng.below(here.len())].clone());
        match self.rng.below(100) {
            0..6 => {
                let list = self.somewhere();
                let mode = if self.rng.chance(50) {
                    "each"
                } else {
                    "together"
                };
                self.make(d, now, list.as_deref(), mode);
            }
            6..12 => {
                let Some((id, key, space, _)) = picked else {
                    return;
                };
                self.tokens += 1;
                let name = format!("{key} #{}", self.tokens);
                let Value::Object(fields) = json!({ "name": name }) else {
                    return;
                };
                let record = RecordRef {
                    space_id: space,
                    id,
                    key_id: String::new(),
                };
                let e = Event::Sync(Sync::Write {
                    now,
                    record,
                    fields,
                });
                self.act(d, e, &format!("names {name}"));
            }
            12..48 => {
                if let Some((e, what)) = self.checkin(d, now) {
                    self.count("check-in");
                    self.act(d, e, &what);
                }
            }
            48..62 => {
                let Some((id, key, space, _)) = picked else {
                    return;
                };
                self.relocate(d, now, id, &key, &space);
            }
            62..67 => {
                let offline = !self.devices[d].phone.offline;
                self.devices[d].phone.offline = offline;
                let what = if offline {
                    "goes offline"
                } else {
                    "is back online"
                };
                self.say(d, what);
            }
            67..73 => {
                let faults = [
                    Fault::LoseAnswer,
                    Fault::Unsent,
                    Fault::Twice,
                    Fault::Unavailable,
                ];
                let fault = faults[self.rng.below(faults.len())];
                let paths = ["/sync/push", "/sync/pull"];
                let path = paths[self.rng.below(paths.len())];
                self.devices[d].phone.faults.push((path.into(), fault));
                self.say(d, &format!("will meet {fault:?} at {path}"));
            }
            _ => self.sync(d),
        }
    }

    fn make(&mut self, d: usize, now: i64, list: Option<&str>, mode: &str) {
        self.tokens += 1;
        let name = format!("H{}", self.tokens);
        let draft = json!({
            "id": null, "name": name, "description": "", "icon": null, "color": null,
            "kind": "build", "often": { "type": "times", "per": "day", "count": 1 },
            "amount": { "target": 9, "unit": "pages", "step": 1 }, "who": null, "reminders": [],
            "category": null, "custom": false, "shape": null, "list": list, "mode": mode,
        });
        let draft = Box::new(serde_json::from_value(draft).unwrap());
        let what = format!("makes {name} ({mode}) in {}", self.place(list));
        self.act(d, Event::Routine(Routine::Save { draft, now }), &what);
    }

    /// Only me, or one of the lists.
    fn somewhere(&mut self) -> Option<String> {
        let n = self.rng.below(5);
        (n > 0).then(|| self.shared[n % 2].clone())
    }

    fn place(&self, list: Option<&str>) -> &'static str {
        match list {
            None => "Only me",
            Some(l) if l == self.shared[0] => "Home",
            Some(_) => "Flat",
        }
    }

    fn relocate(&mut self, d: usize, now: i64, id: String, key: &str, space: &str) {
        let me = self.accounts[self.devices[d].person].user_id.clone();
        let from = (space != me).then(|| space.to_owned());
        let list = self.somewhere();
        if list == from {
            return;
        }
        if list.is_some() {
            self.listed.insert(key.to_owned());
        } else {
            self.taken.insert((key.to_owned(), me.clone()));
        }
        let mode = if self.rng.chance(50) {
            "each"
        } else {
            "together"
        };
        let (a, b) = (self.place(from.as_deref()), self.place(list.as_deref()));
        self.count(&format!("move from {a} to {b}"));
        let before = self.devices[d].records();
        let logs = before.values().filter_map(|r| r.payload.as_ref());
        let its = logs.filter(|p| is(p, "habitLog") && fields(p)["habit"] == *id);
        let known = its.flat_map(log_days).collect();
        let (from, out) = (id.clone(), list.is_none().then_some(me));
        let e = Routine::Move {
            id,
            list,
            mode: mode.into(),
            now,
        };
        let what = format!("moves {key} from {a} to {b} ({mode})");
        self.act(d, Event::Routine(e), &what);
        let after = routines(&self.devices[d].records()).into_iter();
        let to = after
            .filter(|(id, k, ..)| k == key && !before.contains_key(id))
            .map(|(id, ..)| id)
            .collect();
        self.moves.push(Move {
            from,
            to,
            out,
            known,
        });
    }

    /// A sync, sometimes with a check-in while it runs, sometimes cut off by the app's end.
    fn sync(&mut self, d: usize) {
        let now = self.devices[d].phone.now();
        let before = self.devices[d].records();
        let mut during = String::new();
        if self.rng.chance(35)
            && let Some((e, what)) = self.checkin(d, now)
        {
            let at = self.rng.below(30);
            self.devices[d].phone.meanwhile = Some((at, e));
            self.count("check-in during a sync");
            during = format!(" and {what}");
        }
        if self.rng.chance(12) {
            let n = self.rng.below(60);
            self.devices[d].phone.kill_after = Some(n);
        }
        let done = self.devices[d].phone.done.len();
        self.devices[d]
            .phone
            .run(&self.server, Event::Sync(Sync::Sync { now }));
        self.devices[d].phone.meanwhile = None;
        self.revive(d);
        let ended = format!("{:?}", &self.devices[d].phone.done[done..]);
        self.say(d, &format!("syncs{during}: {ended}"));
        self.count("sync");
        // What the sync brought was noted where it was made; this device's is new.
        if !during.is_empty() {
            self.note(d, &before);
        }
    }

    /// Everyone online, syncing until a whole round changes nothing.
    pub fn settle(&mut self) {
        for d in &mut self.devices {
            d.phone.offline = false;
            d.phone.faults.clear();
        }
        let mut last = Vec::new();
        for _ in 0..12 {
            self.clock.advance(3_600_000);
            for d in &mut self.devices {
                if let Some(e) = d.phone.sync(&self.server) {
                    self.log.push(format!("{} settling: {e}", d.name));
                }
            }
            self.watch();
            let held: Vec<Vec<_>> = self
                .devices
                .iter()
                .map(|d| {
                    let all = d.records().into_iter();
                    all.map(|(id, r)| (id, r.seq, r.dirty, r.payload)).collect()
                })
                .collect();
            if held == last {
                return;
            }
            last = held;
        }
        panic!("devices still changing after 12 rounds of syncs");
    }

    /// Whether somebody else than `user` took the routine out to Only me once.
    fn taken_from(&self, key: &str, user: &str) -> bool {
        self.taken.iter().any(|(k, by)| k == key && by != user)
    }

    /// Whether check-ins may stay in a list their routine is gone from: a device that didn't have
    /// one of these days yet moved it, and it went, then or by later moves, to somebody else's
    /// Only me. A move doesn't delete what it didn't know.
    fn may_stay(&self, log: &Obj) -> bool {
        let f = fields(log);
        let (habit, user) = (f["habit"].as_str().unwrap(), f["user"].as_str().unwrap());
        let days = log_days(log);
        self.moves.iter().any(|m| {
            m.from == habit && days.iter().any(|d| !m.known.contains(d)) && self.went_out(m, user)
        })
    }

    /// Whether a move took a routine to the Only me of somebody else than `user`, or a later one
    /// its copy.
    fn went_out(&self, m: &Move, user: &str) -> bool {
        let mut later = self.moves.iter().filter(|l| m.to.contains(&l.from));
        m.out.as_ref().is_some_and(|by| by != user) || later.any(|l| self.went_out(l, user))
    }

    /// What has to hold once settled; each failure as a line.
    pub fn check(&mut self) -> Vec<String> {
        let mut problems = Vec::new();
        for (person, account) in self.accounts.iter().enumerate() {
            let name = format!("fresh-{person}");
            let mut fresh = sign_in(&self.server, account, person, &name, &self.clock);
            for _ in 0..3 {
                assert_eq!(fresh.phone.sync(&self.server), None, "{name}: sync failed");
            }
            self.devices.push(fresh);
        }
        let held: Vec<Records> = self.devices.iter().map(Device::records).collect();
        for (i, records) in held.iter().enumerate() {
            let name = &self.devices[i].name;
            let person = self.devices[i].person;
            let first = self.devices.iter().position(|d| d.person == person);
            for (j, all) in [(first.unwrap(), true), (0, false)] {
                let routine = |r: &LocalRecord| {
                    let p = r.payload.as_ref()?;
                    (p["type"].as_str()?.starts_with("habit")
                        && (all || self.shared.contains(&r.space_id)))
                    .then(|| json!([r.space_id, p]))
                };
                let of = |k: usize| -> BTreeMap<&String, Value> {
                    let all = held[k].iter();
                    all.filter_map(|(id, r)| Some((id, routine(r)?))).collect()
                };
                let (a, b) = (of(i), of(j));
                for id in a.keys().chain(b.keys()).collect::<BTreeSet<_>>() {
                    if a.get(*id) != b.get(*id) {
                        problems.push(format!(
                            "{name} and {} differ on {id}:\n    {:?}\n    {:?}",
                            self.devices[j].name,
                            a.get(*id).map(Value::to_string),
                            b.get(*id).map(Value::to_string)
                        ));
                    }
                }
            }
            for r in records.values() {
                if r.dirty {
                    problems.push(format!("{name}: {} is still to push", r.id));
                }
                let Some(p) = r.payload.as_ref().filter(|p| is(p, "habitLog")) else {
                    continue;
                };
                let habit = fields(p)["habit"].as_str().unwrap().to_owned();
                if !records.contains_key(&habit) && !self.may_stay(p) {
                    let p = json!(p);
                    problems.push(format!("{name}: check-ins without their routine: {p}"));
                }
            }
            let kept = self.devices[i].phone.store.get_meta("rescued").unwrap();
            let kept: Vec<Value> = kept.map_or(vec![], |k| serde_json::from_str(&k).unwrap());
            let me = &self.accounts[person].user_id;
            for p in kept.iter().map(|k| &k["payload"]) {
                let id = p["fields"]["habit"].as_str();
                let of = |id: &str| self.keys.get(id);
                let key = match p["type"].as_str() {
                    Some("habit") => p["fields"]["name"]
                        .as_str()
                        .and_then(|n| n.split(' ').next()),
                    Some("habitLog" | "habitPrefs") => id.and_then(of).map(String::as_str),
                    _ => continue,
                };
                // What someone took out to Only me is out of this one's reach, and stays kept.
                if !key.is_some_and(|key| self.taken_from(key, me)) {
                    problems.push(format!("{name}: still kept: {p}"));
                }
            }
            for (_, key, space, _) in routines(records) {
                if self.shared.contains(&space) && !self.listed.contains(&key) {
                    problems.push(format!("{name}: {key} was never moved into a list"));
                }
            }
        }
        for ((key, user, date), e) in &self.days {
            // Somebody else took it out to Only me.
            if self.taken_from(key, user) {
                continue;
            }
            let took = self.taken.contains(&(key.clone(), user.clone()));
            let mine = self
                .devices
                .iter()
                .zip(&held)
                .filter(|(d, _)| self.accounts[d.person].user_id == *user);
            for (d, records) in mine {
                let found: Vec<_> = days(records)
                    .into_iter()
                    .filter(|((k, u, on, _), _)| (k, u, on) == (key, user, date))
                    .map(|(_, day)| day)
                    .collect();
                // Out of a list, a day may be everyone's added up, which their own doesn't lower.
                let there = found.iter().any(|(count, stamp)| {
                    (*stamp == e.stamp && *count == e.value)
                        || took && (*stamp >= e.stamp || count.as_f64() >= e.value.as_f64())
                });
                if !there {
                    problems.push(format!(
                        "{}: {key} on {date} of {} is lost: {e:?}; there: {found:?}",
                        d.name, self.accounts[d.person].email
                    ));
                }
            }
        }
        for (key, e) in &self.names {
            let by = &self.accounts[self.devices[e.device].person].user_id;
            if self.taken_from(key, by) {
                continue;
            }
            let found: Vec<_> = held
                .iter()
                .flat_map(routines)
                .filter(|(_, k, ..)| k == key)
                .map(|(.., p)| (fields(&p)["name"].clone(), time_of(&p, "name")))
                .collect();
            if !found.iter().any(|(name, _)| *name == e.value) {
                problems.push(format!("the name {e:?} is lost; there: {found:?}"));
            }
        }
        problems
    }
}
