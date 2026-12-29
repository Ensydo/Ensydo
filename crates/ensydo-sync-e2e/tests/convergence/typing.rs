//! Several devices typing in one description at once: every one adds, changes and takes out
//! lines of its own and saves with every pause, over the text its screen had, while the others'
//! lines come in ([`Sync::WriteText`]). Afterwards every line is there once, as its writer left
//! it.

use std::collections::BTreeMap;

use ensydo_core::Event;
use ensydo_core::features::sync::Event as Sync;
use ensydo_kernel::sync::engine::RecordRef;
use serde_json::json;

use super::Rng;
use super::common::{Clock, Fault, Server, replay_randomness, task};
use super::lists::{Device, sign_in};

pub struct Run {
    server: Server,
    clock: Clock,
    rng: Rng,
    devices: Vec<Device>,
    /// What each device's screen has in the field.
    shown: Vec<String>,
    /// Each line as it was last left; none: taken out.
    lines: BTreeMap<String, Option<String>>,
    space: String,
    /// Whether its writers leave an empty line between two.
    apart: bool,
    /// Every answer to a push that got there arrives.
    answered: bool,
    /// Once an answer was lost, a line may be there twice, or one taken out be back: counted, no
    /// problem.
    lenient: bool,
    /// Whether the answer to a push that got there was lost.
    lost: bool,
    /// Says when an app is closed and started again, if any is: apart from `rng`, so a seed types
    /// the same with it and without.
    closing: Option<Rng>,
    email: String,
    n: u64,
    pub log: Vec<String>,
    pub counts: BTreeMap<String, usize>,
}

/// The line's name: its first word.
fn name(line: &str) -> &str {
    line.split(' ').next().unwrap_or_default()
}

impl Run {
    pub fn new(seed: u64) -> Option<Self> {
        let server = Server::start_discoverable()?;
        replay_randomness(seed);
        let clock = Clock::new();
        let rng = Rng(seed ^ 0x7e_c57);
        let account = server.sign_up("ana");
        let mut devices: Vec<Device> = (0..3)
            .map(|i| sign_in(&server, &account, 0, &format!("d{i}"), &clock))
            .collect();
        let id = task(1);
        let error = devices[0]
            .phone
            .write(&server, &id, json!({ "title": "T", "order": "a0" }));
        assert_eq!(error, None);
        for d in &mut devices {
            assert_eq!(d.phone.sync(&server), None);
        }
        let space = devices[0].records()[&id].space_id.clone();
        Some(Self {
            server,
            clock,
            rng,
            shown: vec![String::new(); devices.len()],
            devices,
            lines: BTreeMap::new(),
            space,
            apart: !seed.is_multiple_of(2),
            answered: false,
            lenient: false,
            lost: false,
            closing: None,
            email: account.email.clone(),
            n: 0,
            log: Vec::new(),
            counts: BTreeMap::new(),
        })
    }

    /// For runs of any length: in every other two seeds no answer is lost. Every line has to be
    /// there once, unless an answer was lost in the run: then none may be missing, but one may be
    /// there twice (Zyx6h8Tk).
    pub fn long(seed: u64) -> Option<Self> {
        let mut run = Self::new(seed)?;
        run.answered = (seed / 2).is_multiple_of(2);
        run.lenient = true;
        Some(run)
    }

    /// The same with apps that are closed now and then, and started again.
    pub fn closing(seed: u64) -> Option<Self> {
        let mut run = Self::new(seed)?;
        run.closing = Some(Rng(seed ^ 0xc1_05ed));
        Some(run)
    }

    fn body(&self, d: usize) -> String {
        let r = self.devices[d].records().remove(&task(1)).unwrap();
        let p = json!(r.payload.unwrap());
        p["fields"]["body"].as_str().unwrap_or_default().to_owned()
    }

    fn say(&mut self, d: usize, what: &str) {
        self.log.push(format!("d{d} {what}"));
    }

    /// The next thing typed on device `d`, and what it was typed over.
    fn typed(&mut self, d: usize) -> (String, String) {
        let was = self.shown[d].clone();
        let mut lines: Vec<String> = was.split('\n').map(str::to_owned).collect();
        if was.is_empty() {
            lines.clear();
        }
        let own = format!("d{d}-");
        let mine: Vec<usize> = (0..lines.len())
            .filter(|&i| lines[i].starts_with(&own))
            .collect();
        let roll = self.rng.below(100);
        self.n += 1;
        if mine.is_empty() || roll < 25 {
            let line = format!("{own}{} w", self.n);
            let at = self.rng.below(lines.len() + 1);
            self.lines
                .insert(name(&line).to_owned(), Some(line.clone()));
            if self.apart && !lines.is_empty() {
                lines.insert(at, String::new());
            }
            // The empty line is between it and what's there.
            lines.insert(at + usize::from(self.apart && at > 0), line);
        } else {
            let at = mine[self.rng.below(mine.len())];
            if roll < 35 {
                let line = lines.remove(at);
                // With the empty line below it, or above the last one.
                let beside = at.min(lines.len().saturating_sub(1));
                if lines.get(beside).is_some_and(String::is_empty) {
                    lines.remove(beside);
                }
                self.lines.insert(name(&line).to_owned(), None);
            } else {
                // Typed on, or its last word typed over.
                let line = if roll < 85 {
                    format!("{}{}", lines[at], self.n % 10)
                } else {
                    format!("{} x{}", name(&lines[at]), self.n)
                };
                self.lines
                    .insert(name(&line).to_owned(), Some(line.clone()));
                lines[at] = line;
            }
        }
        let text = lines.join("\n");
        self.shown[d].clone_from(&text);
        self.log
            .push(format!("d{d} types {text:?}\n     over {was:?}"));
        (was, text)
    }

    fn save(&self, d: usize, (was, text): (String, String)) -> Event {
        Event::Sync(Sync::WriteText {
            now: self.devices[d].phone.now(),
            record: RecordRef {
                space_id: self.space.clone(),
                id: task(1),
                key_id: String::new(),
            },
            field: "body".into(),
            text,
            was,
        })
    }

    /// The pushes of each device still to come whose answer gets lost.
    fn to_lose(&self) -> Vec<usize> {
        let faults = self.devices.iter().map(|d| &d.phone.faults);
        faults
            .map(|f| f.iter().filter(|(_, f)| *f == Fault::LoseAnswer).count())
            .collect()
    }

    pub fn step(&mut self, _: usize) {
        let before = self.to_lose();
        self.act();
        for (d, (now, before)) in self.to_lose().into_iter().zip(before).enumerate() {
            if now < before {
                self.lost = true;
                self.say(d, "got no answer to a push that arrived");
                *self.counts.entry("answers lost".into()).or_default() += 1;
            }
        }
    }

    fn act(&mut self) {
        self.clock
            .advance(1 + i64::try_from(self.rng.below(3000)).unwrap());
        if let Some(closing) = &mut self.closing
            && closing.below(100) < 15
        {
            let d = closing.below(self.devices.len());
            let device = &mut self.devices[d];
            device.phone.reopen(device.master.clone());
            device.start(&self.server, &self.email);
            self.shown[d] = self.body(d);
            self.say(d, "is closed and started again");
        }
        let d = self.rng.below(self.devices.len());
        match self.rng.below(100) {
            0..45 => {
                // Several pauses in a row.
                for _ in 0..=self.rng.below(4) {
                    let typed = self.typed(d);
                    let event = self.save(d, typed);
                    self.devices[d].phone.run(&self.server, event);
                    let body = self.body(d);
                    self.say(d, &format!("has   {body:?}"));
                }
            }
            // The screen shows what's stored.
            45..60 => {
                self.shown[d] = self.body(d);
                self.say(d, "looks");
            }
            60..64 => {
                self.devices[d].phone.offline = !self.devices[d].phone.offline;
                let offline = self.devices[d].phone.offline;
                self.say(d, &format!("offline: {offline}"));
            }
            64..68 => {
                let faults = [Fault::LoseAnswer, Fault::Unsent, Fault::Twice];
                let fault = match faults[self.rng.below(faults.len())] {
                    Fault::LoseAnswer if self.answered => Fault::Unsent,
                    fault => fault,
                };
                self.devices[d]
                    .phone
                    .faults
                    .push(("/sync/push".into(), fault));
            }
            roll => {
                // Typing goes on while it syncs.
                if roll < 80 {
                    let typed = self.typed(d);
                    let event = self.save(d, typed);
                    let at = self.rng.below(20);
                    self.devices[d].phone.meanwhile = Some((at, event));
                }
                let now = self.devices[d].phone.now();
                self.devices[d]
                    .phone
                    .run(&self.server, Event::Sync(Sync::Sync { now }));
                // Not reached: typed after it.
                if let Some((_, event)) = self.devices[d].phone.meanwhile.take() {
                    self.devices[d].phone.run(&self.server, event);
                }
                let body = self.body(d);
                self.say(d, &format!("syncs, has {body:?}"));
            }
        }
    }

    pub fn settle(&mut self) {
        for _ in 0..4 {
            for d in &mut self.devices {
                d.phone.offline = false;
                d.phone.faults.clear();
                self.clock.advance(1000);
                assert_eq!(d.phone.sync(&self.server), None);
            }
        }
    }

    pub fn check(&mut self) -> Vec<String> {
        let mut problems = Vec::new();
        let first = self.body(0);
        for d in 1..self.devices.len() {
            if self.body(d) != first {
                problems.push(format!("d{d} has another text"));
            }
        }
        let held: Vec<&str> = first.split('\n').filter(|l| !l.is_empty()).collect();
        for (key, line) in &self.lines {
            let there: Vec<&&str> = held.iter().filter(|l| name(l) == key).collect();
            let want: Vec<&str> = line.iter().map(String::as_str).collect();
            if there.iter().map(|l| **l).ne(want.iter().copied()) {
                if self.lenient && self.lost && want.iter().all(|w| there.contains(&w)) {
                    *self.counts.entry("twice".into()).or_default() += 1;
                    continue;
                }
                problems.push(format!("{key}: {there:?}, left as {want:?}"));
            }
        }
        if !problems.is_empty() {
            problems.push(format!("the text: {first:?}"));
        }
        problems
    }
}
