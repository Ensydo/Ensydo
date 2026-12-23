//! What a sync just brought in that the user hears about (the web's `ActivityWatch.svelte`, with
//! `activity.ts` `drain`, `describe` and `summarize`, and `own-edits.ts` `drainOwn` and
//! `ownCard`): others' activity in shared lists (assigned, completed, added, commented, as each
//! list's notify level and the synced settings say: the kernel's `activity_from`), and the
//! user's own edits on another of their devices (`own_edits_from`, folded while their card shows).
//!
//! The sync's host keeps the tasks and comments each sync brought in, as they were before and
//! after ([`crate::features::sync::Host::take_arrived`]); they wait here until the view has
//! them ([`WAIT_MS`] at most), then become [`ScreenKey::Notices`]' model. The shell shows it: a
//! card while the app is in view, a notification while it isn't, and says so with
//! [`super::Event::NoticesTold`] (the events go; each is told once on this device) and
//! [`super::Event::OwnGone`] (the own card went). Facts only: who, what kind, the task's title,
//! a comment's line, the change as the feed says it; the shell words them.

use std::collections::{BTreeSet, VecDeque};

use ensydo_kernel::activity::{activity_from, activity_prefs, is_seen};
use ensydo_kernel::devices::{Device, device_of, mobile_device};
use ensydo_kernel::js::truthy;
use ensydo_kernel::own_edits::{OWN_EDIT_LIVE_MS, fold_own_edits, own_edits_from};
use ensydo_kernel::sync::shell::Received;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::arrange::plain_title;
use super::feed::{Detail, FeedList, FeedPerson, Said, Say, list_said};
use super::members::{Emails, person_known, unnamed};
use super::search::ListMark;
use crate::features::account::devices::{DeviceName, device_name};

/// A record whose task the view doesn't have yet waits this long, then it's dropped (ms).
pub const WAIT_MS: f64 = 60_000.0;
/// How old news is still told: the phone may not have reached the server for days (the web's
/// `BACKGROUND_NEWS_DAYS`).
pub const NEWS_MS: f64 = 7.0 * 24.0 * 60.0 * 60_000.0;
/// News this fresh is told by itself; older, from a catch-up, together (`LIVE_MS`).
pub const LIVE_MS: f64 = 10.0 * 60_000.0;
/// How many event keys a device remembers as told (`SEEN_MAX`).
const TOLD_MAX: usize = 500;
/// Tasks the own card names, one per line; more are counted in its title (`OWN_LINES`).
pub const OWN_LINES: usize = 3;
/// A subject is cut to this many characters when a detail follows it (`SUBJECT_MAX`).
const SUBJECT_MAX: usize = 40;
/// A comment's line is cut to this many characters (with "…").
const LINE_MAX: usize = 160;

/// What waits and what's to tell, kept in [`super::Screens`].
#[derive(Debug, Default)]
pub(super) struct NoticeState {
    /// Records brought in, with when they came: waiting for the view to have them.
    queue: Vec<(Received, f64)>,
    /// The keys of events told on this device, oldest first.
    told: VecDeque<String>,
    /// Others' events not told yet, as the kernel's JSON.
    events: Vec<Value>,
    /// The user's own edits on the card (folded), until it goes.
    own: Vec<Value>,
    /// Counts the times news folded into the own card: its time starts over.
    own_round: u32,
    /// This device's id (its clock's): its own edits aren't told.
    here: Option<String>,
    /// When this core's screens started (ms): own edits from before are catch-up.
    pub(super) opened: f64,
    /// The time of the last [`NoticeState::follow`] (ms): what's live is as of it.
    now: f64,
    /// Told events' tasks and where their records are: taken back once seen (`retractSeen`).
    posted: VecDeque<(String, Told)>,
    /// Tasks whose told news was all seen since (on another device, or For you's look).
    retract: Vec<String>,
}

/// Who did it, as the feed names them: by their address when they have no profile name.
fn person(view: &ViewData, cx: &Cx, emails: &Emails, id: &str) -> FeedPerson {
    let (name, avatar) = person_known(view, emails, id);
    FeedPerson {
        id: id.to_owned(),
        name,
        you: cx.me.as_deref() == Some(id),
        avatar,
    }
}

/// `s` cut to `max` characters, with "…".
fn cut(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_owned();
    }
    let head: String = s.chars().take(max - 1).collect();
    format!("{}…", head.trim_end())
}

/// Where a notice's record is in its space's sync: what a swipe marks seen.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Told {
    /// The space.
    pub space: String,
    /// The record's seq.
    pub seq: u64,
}

/// Someone else's change the user hears about (`Activity`, worded by `describe`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Notice {
    /// Stable: told once per device.
    pub key: String,
    /// `assigned`, `completed`, `added` or `comment`.
    pub kind: String,
    /// A completion as Won't do.
    pub cancelled: bool,
    /// Its list.
    pub list_id: String,
    /// The list, as the card names it under its news; none when the view hasn't it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub list: Option<FeedList>,
    /// Its task.
    pub task_id: String,
    /// Who; none: "Someone".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<FeedPerson>,
    /// The task's title, plain (empty: "Untitled"), cut when [`Notice::line`] follows it.
    pub subject: String,
    /// A comment's first line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line: Option<String>,
    /// When it happened (ms).
    pub at: f64,
    /// It happened within [`LIVE_MS`]: told by itself; else with the rest of a catch-up.
    pub live: bool,
    /// What a swipe on its notification marks seen.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub told: Option<Told>,
    /// The task's link, which a tap on its notification opens ([`super::link::share`]).
    pub link: String,
}

/// Several events as one card (`summarize`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    /// One person doing one thing (not commenting, not Won't do): "Ana completed 3 tasks", the
    /// tasks below; else "N updates", each event's headline below.
    pub same: bool,
    /// How many.
    pub count: u32,
    /// Who did it all, if one person.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<FeedPerson>,
    /// Their list, when they're all in one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub list_id: Option<String>,
    /// That list, when the view has it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub list: Option<FeedList>,
    /// Their tasks, each once.
    pub task_ids: Vec<String>,
}

/// One change on the own card (`changeText`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnChange {
    /// What it was.
    #[serde(flatten)]
    pub said: Said,
    /// Old → new.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<Detail>,
    /// A date says what it is by itself: only the detail.
    pub date_only: bool,
}

/// A task on the own card.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnLine {
    /// The task.
    pub task_id: String,
    /// Its title, plain; empty: "Untitled".
    pub subject: String,
    /// What changed.
    pub changes: Vec<OwnChange>,
}

/// The device's icon.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DeviceIcon {
    /// A phone or tablet.
    Phone,
    /// A computer.
    Computer,
    /// The command line.
    Terminal,
}

/// The user's own edits on another device (`ownCard`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnCard {
    /// Counts the times news folded in: its time starts over.
    pub round: u32,
    /// Which device: [`DeviceName::Unknown`] "Your other device", [`DeviceName::App`] "Your
    /// phone", else its label.
    pub device: DeviceName,
    /// Its icon.
    pub icon: DeviceIcon,
    /// How many tasks (the title counts them above one).
    pub count: u32,
    /// The first [`OWN_LINES`].
    pub lines: Vec<OwnLine>,
    /// Their list, when all are in one, else the first task's.
    pub list_id: String,
    /// The first task.
    pub task_id: String,
    /// The other tasks, when all are in one list (it opens with them lit).
    pub others: Vec<String>,
}

/// [`ScreenKey::Notices`]' model.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Notices {
    /// Others' events not told yet, in the order they came.
    pub events: Vec<Notice>,
    /// The events as one card, when there's more than one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<Summary>,
    /// The own card, until it goes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub own: Option<OwnCard>,
    /// Tasks whose notification goes: all its news was seen since (on another device too).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub retract: Vec<String>,
}

/// The list a notice is in (`ActivityCard.svelte`'s `list`); none when the view hasn't it.
fn list_of(view: &ViewData, id: &str) -> Option<FeedList> {
    view.all_lists.get(id)?;
    Some(FeedList {
        id: id.to_owned(),
        name: list_said(view, Some(id)).0.unwrap_or_default(),
        mark: ListMark::of(view, id),
        trashed: view.trashed_lists.iter().any(|t| t == id),
    })
}

/// [`ensydo_kernel::activity::ActivityView`] over the view.
struct Activity<'a>(&'a ViewData);

impl ensydo_kernel::activity::ActivityView for Activity<'_> {
    fn task(&self, id: &str) -> Option<ensydo_kernel::merge::Obj> {
        self.0.tasks.get(id).cloned()
    }
    fn follows(&self, task_id: &str) -> Option<bool> {
        self.0.follows.get(task_id).and_then(Value::as_bool)
    }
    fn notify_level(&self, list_id: &str) -> Option<String> {
        self.0
            .notify_levels
            .get(list_id)
            .and_then(Value::as_str)
            .map(str::to_owned)
    }
}

fn str_of<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Value::as_str)
}

/// Whether the view has what a record is about yet (`inView`).
fn in_view(view: &ViewData, r: &Received) -> bool {
    let fields = r.after.get("fields");
    if r.after.get("type").and_then(Value::as_str) == Some("comment") {
        let Some(task) = fields
            .and_then(|f| f.get("item"))
            .and_then(Value::as_str)
            .and_then(|id| view.tasks.get(id))
        else {
            return false;
        };
        return task
            .get("comments")
            .and_then(Value::as_array)
            .is_some_and(|cs| cs.iter().any(|c| str_of(c, "id") == Some(r.id.as_str())));
    }
    view.tasks.contains_key(&r.id)
}

impl NoticeState {
    /// Takes what syncs brought in (`arrived`, at `now`), and works out what of the records
    /// waiting the view has now; whether the model changed.
    pub(super) fn follow(
        &mut self,
        arrived: Vec<Received>,
        here: Option<String>,
        now: f64,
        view: &ViewData,
        cx: &Cx,
        settings: Option<&ensydo_kernel::merge::Obj>,
    ) -> bool {
        if here.is_some() {
            self.here = here;
        }
        self.now = now;
        self.queue.extend(arrived.into_iter().map(|r| (r, now)));
        if self.queue.is_empty() {
            return false;
        }
        let (ready, waiting): (Vec<_>, Vec<_>) = std::mem::take(&mut self.queue)
            .into_iter()
            .partition(|(r, _)| in_view(view, r));
        self.queue = waiting
            .into_iter()
            .filter(|(_, since)| now - since < WAIT_MS)
            .collect();
        if ready.is_empty() {
            return false;
        }
        let ready: Vec<Received> = ready.into_iter().map(|(r, _)| r).collect();
        // (What was taken back is said once.)
        let mut changed = !self.retract.is_empty();
        self.retract.clear();
        if let Some(me) = cx.me.as_deref() {
            let events = activity_from(
                &ready,
                &Activity(view),
                me,
                activity_prefs(settings),
                now - NEWS_MS,
            )
            .unwrap_or_default();
            let seen = |space: &str| view.seen.get(space).and_then(Value::as_f64);
            for e in events {
                let space = str_of(&e, "space");
                let seq = e.get("seq").and_then(Value::as_f64);
                let key = str_of(&e, "key").unwrap_or("").to_owned();
                if is_seen(space, seq, seen) || self.told.contains(&key) {
                    continue;
                }
                self.told.push_back(key);
                if self.told.len() > TOLD_MAX {
                    self.told.pop_front();
                }
                if let (Some(task), Some(space), Some(seq)) = (
                    str_of(&e, "itemId"),
                    space,
                    e.get("seq").and_then(Value::as_u64),
                ) {
                    self.posted.push_back((
                        task.to_owned(),
                        Told {
                            space: space.to_owned(),
                            seq,
                        },
                    ));
                    if self.posted.len() > TOLD_MAX {
                        self.posted.pop_front();
                    }
                }
                self.events.push(e);
                changed = true;
            }
        }
        let own_on = settings
            .and_then(|f| f.get("notifyOwnDevices"))
            .is_none_or(|v| v.is_null() || truthy(Some(v)));
        if let Some(here) = self
            .here
            .as_deref()
            .filter(|_| own_on && !view.devices.is_empty())
        {
            let edits = own_edits_from(
                &ready,
                |d| view.devices.contains_key(d),
                here,
                now,
                OWN_EDIT_LIVE_MS,
                self.opened,
            );
            if !edits.is_empty() {
                let mut all = std::mem::take(&mut self.own);
                all.extend(edits);
                self.own = fold_own_edits(&all)
                    .into_iter()
                    .filter(|e| {
                        e.get("changes")
                            .and_then(Value::as_array)
                            .is_some_and(|c| !c.is_empty())
                    })
                    .collect();
                self.own_round = self.own_round.wrapping_add(1);
                changed = true;
            }
        }
        changed
    }

    /// Records wait for the view, or told news may be seen since.
    pub(super) fn waiting(&self) -> bool {
        !self.queue.is_empty() || !self.posted.is_empty()
    }

    /// `retractSeen`: the tasks whose told news is all seen now (a seen mark synced in from
    /// another device, or this one's) go into [`Notices::retract`]; whether that changed.
    pub(super) fn retract_seen(&mut self, view: &ViewData) -> bool {
        let seen = |space: &str| view.seen.get(space).and_then(Value::as_f64);
        #[expect(clippy::cast_precision_loss, reason = "a sync's seq, < 2^53")]
        let is = |t: &Told| is_seen(Some(&t.space), Some(t.seq as f64), seen);
        // Each task's: all of its seen.
        let mut all: std::collections::BTreeMap<&str, bool> = std::collections::BTreeMap::new();
        for (task, t) in &self.posted {
            let seen = is(t);
            all.entry(task).and_modify(|a| *a &= seen).or_insert(seen);
        }
        let gone: BTreeSet<String> = all
            .into_iter()
            .filter(|(_, seen)| *seen)
            .map(|(task, _)| task.to_owned())
            .collect();
        if gone.is_empty() {
            return false;
        }
        self.posted.retain(|(task, _)| !gone.contains(task));
        self.retract = gone.into_iter().collect();
        true
    }

    /// The shell told these events: they go.
    pub(super) fn told(&mut self, keys: &[String]) -> bool {
        let before = self.events.len();
        self.events
            .retain(|e| !keys.iter().any(|k| str_of(e, "key") == Some(k.as_str())));
        self.events.len() != before
    }

    /// The own card went.
    pub(super) fn own_gone(&mut self) -> bool {
        !std::mem::take(&mut self.own).is_empty()
    }

    /// Another account or a sign-out: nothing of the last one's is told.
    pub(super) fn forget(&mut self) {
        let opened = self.opened;
        *self = Self {
            opened,
            ..Self::default()
        };
    }

    /// The shared lists (`shared`) of the events to tell whose doer the notice would call
    /// "Someone" (no profile name, no known address in `emails`): their people are asked for, so
    /// the notices after them name them (0mn7OSZk). Unlike the web's `drain`, the notices don't
    /// wait for them: a shell may tell only the first model (Android's background sync).
    pub(super) fn unnamed_lists(
        &self,
        view: &ViewData,
        cx: &Cx,
        emails: &Emails,
        shared: &BTreeSet<String>,
    ) -> BTreeSet<String> {
        let me = cx.me.as_deref();
        self.events
            .iter()
            .filter(|e| str_of(e, "by").is_some_and(|by| unnamed(view, emails, me, by)))
            .filter_map(|e| str_of(e, "listId").filter(|l| shared.contains(*l)))
            .map(str::to_owned)
            .collect()
    }

    /// The model, as of `view`, naming people by their address when they have no profile name
    /// (`emails`).
    pub(super) fn build(&self, view: &ViewData, cx: &Cx, emails: &Emails) -> Notices {
        let now = self.now;
        let events: Vec<Notice> = self
            .events
            .iter()
            .map(|e| notice(view, cx, emails, e, now))
            .collect();
        let summary = if events.len() > 1 {
            summarize(&events)
        } else {
            None
        };
        Notices {
            events,
            summary,
            own: own_card(view, cx, emails, &self.own, self.own_round),
            retract: self.retract.clone(),
        }
    }
}

/// An event as a notice (`describe`'s facts).
fn notice(view: &ViewData, cx: &Cx, emails: &Emails, e: &Value, now: f64) -> Notice {
    let kind = str_of(e, "kind").unwrap_or("").to_owned();
    let task_id = str_of(e, "itemId").unwrap_or("").to_owned();
    let task = view.tasks.get(&task_id);
    let title = plain_title(
        task.and_then(|t| t.get("title"))
            .and_then(Value::as_str)
            .unwrap_or(""),
    );
    let line = (kind == "comment")
        .then(|| {
            let id = str_of(e, "commentId")?;
            let body = task?
                .get("comments")?
                .as_array()?
                .iter()
                .find(|c| str_of(c, "id") == Some(id))
                .and_then(|c| str_of(c, "body"))?;
            body.split('\n')
                .find(|l| !l.trim().is_empty())
                .map(|l| cut(l, LINE_MAX))
        })
        .flatten();
    let subject = if line.is_some() {
        cut(&title, SUBJECT_MAX)
    } else {
        title
    };
    let at = e.get("at").and_then(Value::as_f64).unwrap_or(f64::NAN);
    let told = match (str_of(e, "space"), e.get("seq").and_then(Value::as_u64)) {
        (Some(space), Some(seq)) if seq != 0 => Some(Told {
            space: space.to_owned(),
            seq,
        }),
        _ => None,
    };
    Notice {
        key: str_of(e, "key").unwrap_or("").to_owned(),
        cancelled: truthy(e.get("cancelled")),
        list_id: str_of(e, "listId").unwrap_or("").to_owned(),
        list: str_of(e, "listId").and_then(|id| list_of(view, id)),
        by: str_of(e, "by").map(|id| person(view, cx, emails, id)),
        subject,
        line,
        live: now - at < LIVE_MS,
        at,
        told,
        link: String::new(),
        task_id,
        kind,
    }
}

/// `summarize`: one person doing one thing, or several.
fn summarize(events: &[Notice]) -> Option<Summary> {
    let first = events.first()?;
    let by_id = |n: &Notice| n.by.as_ref().map(|b| b.id.clone());
    let same = first.kind != "comment"
        && events
            .iter()
            .all(|e| e.kind == first.kind && !e.cancelled && by_id(e) == by_id(first));
    let one_list = events.iter().all(|e| e.list_id == first.list_id);
    let one_by = events.iter().all(|e| by_id(e) == by_id(first));
    let mut ids: Vec<String> = Vec::new();
    let mut seen = BTreeSet::new();
    for e in events {
        if seen.insert(e.task_id.clone()) {
            ids.push(e.task_id.clone());
        }
    }
    Some(Summary {
        same,
        count: u32::try_from(events.len()).unwrap_or(u32::MAX),
        by: if one_by { first.by.clone() } else { None },
        list_id: one_list.then(|| first.list_id.clone()),
        list: one_list.then(|| first.list.clone()).flatten(),
        task_ids: ids,
    })
}

/// The device's icon (`deviceIcon`).
fn icon_of(ua: Option<&str>) -> DeviceIcon {
    let Some(ua) = ua.filter(|u| !u.is_empty()) else {
        return DeviceIcon::Computer;
    };
    let d = device_of(ua);
    if d == Device::Cli {
        DeviceIcon::Terminal
    } else if mobile_device(&d) {
        DeviceIcon::Phone
    } else {
        DeviceIcon::Computer
    }
}

/// `ownCard`: the device, then a line per task.
fn own_card(
    view: &ViewData,
    cx: &Cx,
    emails: &Emails,
    edits: &[Value],
    round: u32,
) -> Option<OwnCard> {
    let first = edits.first()?;
    let at = |e: &Value| e.get("at").and_then(Value::as_f64).unwrap_or(f64::NAN);
    let last = edits
        .iter()
        .fold(first, |a, b| if at(b) > at(a) { b } else { a });
    let ua = str_of(last, "device")
        .and_then(|d| view.devices.get(d))
        .and_then(Value::as_str);
    let say = Say::new(view, cx, emails);
    let lines = edits
        .iter()
        .take(OWN_LINES)
        .map(|e| {
            let task_id = str_of(e, "itemId").unwrap_or("").to_owned();
            let list = str_of(e, "listId").unwrap_or("");
            let subject = plain_title(
                view.tasks
                    .get(&task_id)
                    .and_then(|t| t.get("title"))
                    .and_then(Value::as_str)
                    .unwrap_or(""),
            );
            let changes = e
                .get("changes")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_object)
                .map(|c| {
                    let mut ev = c.clone();
                    ev.insert("list".into(), list.into());
                    let (said, detail) = say.describe(&ev);
                    let date_only =
                        c.get("field").and_then(Value::as_str) == Some("start") && detail.is_some();
                    OwnChange {
                        said,
                        detail,
                        date_only,
                    }
                })
                .collect();
            OwnLine {
                task_id,
                subject,
                changes,
            }
        })
        .collect();
    let ids: Vec<String> = edits
        .iter()
        .map(|e| str_of(e, "itemId").unwrap_or("").to_owned())
        .collect();
    let list_id = str_of(first, "listId").unwrap_or("").to_owned();
    let one_list = edits
        .iter()
        .all(|e| str_of(e, "listId") == Some(list_id.as_str()));
    Some(OwnCard {
        round,
        device: device_name(ua),
        icon: icon_of(ua),
        count: u32::try_from(edits.len()).unwrap_or(u32::MAX),
        lines,
        list_id,
        task_id: ids.first().cloned().unwrap_or_default(),
        others: if one_list && ids.len() > 1 {
            ids.get(1..).unwrap_or_default().to_vec()
        } else {
            Vec::new()
        },
    })
}
