//! Get started (`apps/web` `lib/get-started.ts`, the state of `get-started.svelte.ts` and
//! `GetStartedHost.svelte`): the checklist atop the Inbox and Today, each step with where it
//! stands, and the step the card shows.
//!
//! What only the device knows (notifications allowed, backups made, the backup card's Later, since
//! when local mode runs) comes in the key ([`StartDevice`]); what the account has (tasks, dates,
//! the tour, devices, the steps done, skipped and hidden: the synced `started`) is read here. The
//! writes are the settings feature's (`features::settings`), worked out by [`with_done`],
//! [`with_skipped`] and [`with_hidden`].

use std::collections::BTreeSet;

use ensydo_kernel::devices::{Device, device_of};
use ensydo_kernel::view::ViewData;
use ensydo_kernel::zone::Zone as _;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use super::Cx;

/// `STEP_IDS`, in the checklist's order.
pub const STEP_IDS: [&str; 9] = [
    "task",
    "showcase",
    "phone",
    "reminders",
    "date",
    "devices",
    "extension",
    "backup",
    "import",
];

/// `BACKUP_LATER_TASKS`: Later brings the backup card back after this many more tasks.
pub const BACKUP_LATER_TASKS: i64 = 3;
/// `BACKUP_NET_MS`: open backups come first, once, after this long…
pub const BACKUP_NET_MS: i64 = 14 * 24 * 60 * 60 * 1000;
/// `BACKUP_NET_TASKS`: …or this many tasks.
pub const BACKUP_NET_TASKS: i64 = 30;
/// `DEVICES_TASKS`: "Other devices" becomes the card after this many own tasks.
pub const DEVICES_TASKS: i64 = 10;

/// What this device is and has (`StartEnv`, and the device's `StartFacts`, `BackupCue` and
/// `DevicesCue`): the shell's. A change is a new key.
#[derive(Debug, Clone, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StartDevice {
    /// Local mode: no account, no server.
    pub local: bool,
    /// An Android app.
    pub native: bool,
    /// The desktop app.
    pub desktop: bool,
    /// The browser extension's own pages.
    pub extension: bool,
    /// A phone's browser: `android`, `ios`; none: neither.
    pub mobile: Option<String>,
    /// Notifications can be turned on here at all.
    pub notifications: bool,
    /// The sync flow's ways in show here (local mode).
    pub sync: bool,
    /// The steps this shell has a way to (none: every step). A step it can't open yet is left out.
    pub offers: Option<Vec<String>>,
    /// The local data was read (and synced once): until then nothing shows.
    pub ready: bool,
    /// Notifications are on here.
    pub notifications_on: bool,
    /// Notifications are blocked here: the step says where to allow them.
    pub blocked: bool,
    /// Running from the phone's home screen (an installed web app).
    pub home_screen: bool,
    /// Backups are made on this device.
    pub backups: bool,
    /// Tasks made when Later was tapped on the backup card.
    pub later_at: Option<i64>,
    /// The backup safety net was shown.
    pub net_shown: bool,
    /// Since when this device runs in local mode (ms).
    pub since: Option<i64>,
    /// This start of the app began before local mode did: it's the first session.
    pub first_session: bool,
}

/// A step and where it stands: `done`, `skipped` or `open`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StepRow {
    /// Its id ([`STEP_IDS`]).
    pub id: String,
    /// `done` (once, for good), `skipped` or `open`.
    pub state: String,
}

/// Get started's model.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartScreen {
    /// The steps shown, in order.
    pub steps: Vec<StepRow>,
    /// Ticked off: done or skipped.
    pub done: usize,
    /// Steps neither done nor skipped.
    pub open: usize,
    /// Hidden (its ⋯): only the account menu has it.
    pub hidden: bool,
    /// The first task was made: the steps begin with it.
    pub begun: bool,
    /// Shown atop the Inbox and Today: ready, begun, not hidden, something left to do.
    pub shown: bool,
    /// The step the card shows (none: the row only). The shell may fold it into the row.
    pub card: Option<String>,
    /// The card is the backup safety net, not shown before: the shell notes it was.
    pub net_due: bool,
    /// Tasks there are: what Later on the backup card keeps ([`StartDevice::later_at`]).
    pub tasks: i64,
    /// Steps done now and not recorded yet: the shell records them (settings `startDone`).
    pub fresh: Vec<String>,
    /// Notifications are blocked here (the reminders step's words).
    pub blocked: bool,
    /// The date step's Pick a date: the newest open task without a date, to open where its date
    /// is set (none: no such task, or the step isn't open).
    pub date_task: Option<String>,
}

/// The synced `started`: steps done and skipped (when, ISO), and when it was hidden.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Started {
    done: Map<String, Value>,
    skipped: Map<String, Value>,
    hidden: Option<String>,
}

impl Started {
    /// The settings record's `started` (missing or odd: nothing done).
    #[must_use]
    pub fn of(fields: Option<&Map<String, Value>>) -> Self {
        let s = fields.and_then(|f| f.get("started"));
        let map = |k: &str| {
            s.and_then(|s| s.get(k))
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default()
        };
        Self {
            done: map("done"),
            skipped: map("skipped"),
            hidden: s
                .and_then(|s| s.get("hidden"))
                .and_then(Value::as_str)
                .map(str::to_owned),
        }
    }

    fn to_value(&self) -> Value {
        json!({ "done": self.done, "skipped": self.skipped, "hidden": self.hidden })
    }

    fn done_at(&self, id: &str) -> Option<&str> {
        self.done.get(id).and_then(Value::as_str)
    }

    /// The guide ran, on whichever device (`done.guide`, [`crate::features::guide`]).
    #[must_use]
    pub fn guided(&self) -> bool {
        self.guided_at().is_some()
    }

    /// When the guide ended (ISO).
    pub(super) fn guided_at(&self) -> Option<&str> {
        self.done_at("guide").filter(|at| !at.is_empty())
    }

    /// Step `id` was done, now or before.
    #[must_use]
    pub fn has_done(&self, id: &str) -> bool {
        self.done_at(id).is_some()
    }

    /// When it was hidden (ISO), if it is.
    #[must_use]
    pub fn hidden_at(&self) -> Option<&str> {
        self.hidden.as_deref()
    }

    fn skipped(&self, id: &str) -> bool {
        ensydo_kernel::js::truthy(self.skipped.get(id))
    }
}

/// `stepsFor`: the steps that apply on this device, in order (and that the shell can open).
#[must_use]
pub fn steps_for(d: &StartDevice) -> Vec<&'static str> {
    STEP_IDS
        .into_iter()
        .filter(|id| match *id {
            "phone" => !d.local && !d.native,
            "devices" => d.local && d.sync,
            "extension" => (!d.local || d.sync) && !d.native && d.mobile.is_none(),
            "backup" => d.local && (d.native || d.desktop),
            "reminders" => d.notifications,
            _ => true,
        })
        .filter(|id| {
            d.offers
                .as_ref()
                .is_none_or(|o| *id == "task" || o.iter().any(|x| x == id))
        })
        .collect()
}

/// What the account has (`StartFacts` without the device's).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Facts {
    /// Any task exists.
    pub tasks: bool,
    /// Any task has a start date.
    pub dated: bool,
    /// A showcase was added.
    pub showcase: bool,
    /// An app among the user's devices.
    pub app: bool,
    /// An extension among them.
    pub extension: bool,
}

impl Facts {
    /// Read from the view and the settings.
    #[must_use]
    pub fn of(v: &ViewData, fields: Option<&Map<String, Value>>) -> Self {
        let mut app = false;
        let mut extension = false;
        for ua in v.devices.values().filter_map(Value::as_str) {
            match device_of(ua) {
                Device::App => app = true,
                Device::Extension { .. } => extension = true,
                _ => {}
            }
        }
        Self {
            tasks: !v.tasks.is_empty(),
            dated: v
                .tasks
                .values()
                .any(|t| ensydo_kernel::js::truthy(t.get("start"))),
            showcase: showcases(fields).next().is_some(),
            app,
            extension,
        }
    }
}

/// The showcases added (their projects' ids).
fn showcases(fields: Option<&Map<String, Value>>) -> impl Iterator<Item = &String> {
    fields
        .and_then(|f| f.get("showcases"))
        .and_then(Value::as_object)
        .into_iter()
        .flat_map(Map::keys)
}

/// `doneNow`: whether what `id` asks for is there now.
#[must_use]
pub fn done_now(id: &str, f: &Facts, d: &StartDevice) -> bool {
    match id {
        "task" => f.tasks,
        "date" => f.dated,
        "showcase" => f.showcase,
        "phone" => d.native || (d.mobile.is_some() && d.home_screen) || f.app,
        "extension" => d.extension || f.extension,
        "reminders" => d.notifications_on,
        "backup" => d.backups,
        // Import is ticked off by its run, "Other devices" by its answer.
        _ => false,
    }
}

/// `stepStates`: each step with where it stands.
#[must_use]
pub fn step_states(ids: &[&str], started: &Started, now: impl Fn(&str) -> bool) -> Vec<StepRow> {
    ids.iter()
        .map(|id| StepRow {
            id: (*id).to_owned(),
            state: if started.done_at(id).is_some() || now(id) {
                "done"
            } else if started.skipped(id) {
                "skipped"
            } else {
                "open"
            }
            .to_owned(),
        })
        .collect()
}

/// `shownSteps`: what was done by itself before the first task is left out; the first task
/// always counts.
#[must_use]
pub fn shown_steps(states: Vec<StepRow>, started: &Started) -> Vec<StepRow> {
    let first = started.done_at("task");
    states
        .into_iter()
        .filter(|s| {
            let at = started.done_at(&s.id);
            s.id == "task"
                || s.state != "done"
                || at.is_none()
                || first.is_some_and(|f| at.is_some_and(|a| a > f))
        })
        .collect()
}

/// `backupHeld`: Later holds the backup card back until a few more tasks were made.
#[must_use]
pub fn backup_held(tasks: i64, d: &StartDevice) -> bool {
    d.later_at.is_some_and(|at| tasks < at + BACKUP_LATER_TASKS)
}

/// `backupNetDue`: backups still open after two weeks or 30 tasks, and not shown yet.
#[must_use]
pub fn backup_net_due(tasks: i64, d: &StartDevice, now: i64) -> bool {
    !d.net_shown && (tasks >= BACKUP_NET_TASKS || d.since.is_some_and(|s| now - s >= BACKUP_NET_MS))
}

/// `devicesDue`: never in the first session (one kept open ends at midnight), then from the
/// second day or after 10 own tasks.
#[must_use]
pub fn devices_due(own: i64, d: &StartDevice, cx: &Cx) -> bool {
    let Some(since) = d.since else { return true };
    #[expect(
        clippy::cast_precision_loss,
        reason = "ms since 1970 are far below 2^53"
    )]
    let next_day = cx.tz.local_date(cx.now) > cx.tz.local_date(since as f64);
    if d.first_session {
        return next_day;
    }
    next_day || own >= DEVICES_TASKS
}

/// `cardStep`: the backups when the safety net is due, else the first open step, without backups
/// while Later holds them or "Other devices" is open, and without "Other devices" (nor local
/// mode's extension) until it's due.
#[must_use]
pub fn card_step(open: &[&str], tasks: i64, own: i64, d: &StartDevice, cx: &Cx) -> Option<String> {
    #[expect(clippy::cast_possible_truncation, reason = "ms since 1970")]
    let now = cx.now as i64;
    let local = d.local;
    if local && open.contains(&"backup") && backup_net_due(tasks, d, now) {
        return Some("backup".to_owned());
    }
    let asking = open.contains(&"devices");
    let due = !local || devices_due(own, d, cx);
    open.iter()
        .find(|id| match **id {
            "devices" => due,
            "backup" => !asking && !(local && backup_held(tasks, d)),
            "extension" => !asking || due,
            _ => true,
        })
        .map(|id| (*id).to_owned())
}

/// The tour's lists (`showcaseLists` of each showcase): what's in them isn't the user's own.
pub(super) fn tour_lists(v: &ViewData, fields: Option<&Map<String, Value>>) -> BTreeSet<String> {
    let str_of =
        |o: &Map<String, Value>, k: &str| o.get(k).and_then(Value::as_str).map(str::to_owned);
    let mut tour = BTreeSet::new();
    for id in showcases(fields) {
        let Some(project) = v.all_lists.get(id) else {
            continue;
        };
        let parent = str_of(&project.fields, "parent");
        let name = str_of(&project.fields, "name");
        let area = parent.filter(|p| {
            v.all_lists.get(p).is_some_and(|a| {
                str_of(&a.fields, "kind").as_deref() == Some("area")
                    && str_of(&a.fields, "name") == name
            })
        });
        let top = area.unwrap_or_else(|| id.clone());
        let mut stack = vec![top.clone()];
        tour.insert(top);
        tour.insert(id.clone());
        while let Some(at) = stack.pop() {
            for (lid, l) in &v.all_lists {
                if str_of(&l.fields, "parent").as_deref() == Some(at.as_str())
                    && tour.insert(lid.clone())
                {
                    stack.push(lid.clone());
                }
            }
        }
    }
    tour
}

/// Tasks outside the tour's lists.
fn own_tasks(v: &ViewData, fields: Option<&Map<String, Value>>) -> i64 {
    let tour = tour_lists(v, fields);
    let n = v
        .tasks
        .values()
        .filter(|t| {
            !t.get("listId")
                .and_then(Value::as_str)
                .is_some_and(|l| tour.contains(l))
        })
        .count();
    i64::try_from(n).unwrap_or(i64::MAX)
}

/// `pickDate`: the newest open task without a date (the last one in the view's order).
fn undated(v: &ViewData) -> Option<String> {
    let truthy = |t: &Map<String, Value>, k: &str| ensydo_kernel::js::truthy(t.get(k));
    v.tasks
        .iter()
        .rev()
        .find(|(_, t)| {
            t.get("kind").and_then(Value::as_str) == Some("task")
                && !truthy(t, "start")
                && !truthy(t, "completedAt")
                && !truthy(t, "deletedAt")
        })
        .map(|(id, _)| id.clone())
}

/// Get started's model for this device.
#[must_use]
pub fn build(
    v: &ViewData,
    fields: Option<&Map<String, Value>>,
    cx: &Cx,
    d: &StartDevice,
) -> StartScreen {
    let started = Started::of(fields);
    let facts = Facts::of(v, fields);
    let ids = steps_for(d);
    let mut steps = step_states(&ids, &started, |id| done_now(id, &facts, d));
    // Local mode's backups are this phone's own: turned on on another one, or before its tasks
    // left for an account and came back, they're off here, and the step is open again.
    if d.local && !d.backups {
        for s in &mut steps {
            if s.id == "backup" && s.state == "done" {
                "open".clone_into(&mut s.state);
            }
        }
    }
    let steps = shown_steps(steps, &started);
    let open: Vec<&str> = steps
        .iter()
        .filter(|s| s.state == "open")
        .map(|s| s.id.as_str())
        .collect();
    let hidden = started.hidden.is_some();
    let begun = steps.iter().any(|s| s.id == "task" && s.state == "done");
    let shown = d.ready && !hidden && begun && !open.is_empty();
    let tasks = i64::try_from(v.tasks.len()).unwrap_or(i64::MAX);
    let card = if shown {
        // Own tasks walk every task: only while "Other devices" waits for them.
        let own = if d.local && open.contains(&"devices") {
            own_tasks(v, fields)
        } else {
            0
        };
        card_step(&open, tasks, own, d, cx)
    } else {
        None
    };
    #[expect(clippy::cast_possible_truncation, reason = "ms since 1970")]
    let net_due = card.as_deref() == Some("backup") && backup_net_due(tasks, d, cx.now as i64);
    let fresh = if d.ready {
        steps
            .iter()
            .filter(|s| s.state == "done" && started.done_at(&s.id).is_none())
            .map(|s| s.id.clone())
            .collect()
    } else {
        Vec::new()
    };
    let date_task = if open.contains(&"date") {
        undated(v)
    } else {
        None
    };
    StartScreen {
        date_task,
        done: steps.iter().filter(|s| s.state != "open").count(),
        open: open.len(),
        steps,
        hidden,
        begun,
        shown,
        card,
        net_due,
        tasks,
        fresh,
        blocked: d.blocked,
    }
}

/// `record` and `mark`: `started` with `ids` done at `at` (ISO), those done before kept as
/// they were. `None`: nothing new.
#[must_use]
pub fn with_done(fields: Option<&Map<String, Value>>, ids: &[String], at: &str) -> Option<Value> {
    let mut s = Started::of(fields);
    let mut changed = false;
    for id in ids {
        if STEP_IDS.contains(&id.as_str()) && s.done_at(id).is_none() {
            s.done.insert(id.clone(), json!(at));
            changed = true;
        }
    }
    changed.then(|| s.to_value())
}

/// `skip`: `started` with step `id` skipped at `at`.
#[must_use]
pub fn with_skipped(fields: Option<&Map<String, Value>>, id: &str, at: &str) -> Value {
    let mut s = Started::of(fields);
    s.skipped.insert(id.to_owned(), json!(at));
    s.to_value()
}

/// `hide` (`hidden`, at `at`) and `unhide`.
#[must_use]
pub fn with_hidden(fields: Option<&Map<String, Value>>, hidden: bool, at: &str) -> Value {
    let mut s = Started::of(fields);
    s.hidden = hidden.then(|| at.to_owned());
    s.to_value()
}

/// `started` with the guide over at `at`: Get started opens as the card. `again` (started again
/// from Settings): hidden on purpose before, it stays hidden.
#[must_use]
pub fn with_guide_done(fields: Option<&Map<String, Value>>, at: &str, again: bool) -> Value {
    let mut s = Started::of(fields);
    s.done.insert("guide".to_owned(), json!(at));
    if !again {
        s.hidden = None;
    }
    s.to_value()
}

/// `started` with the guide not over; `hidden`: put back as it was (Undo of Skip).
#[must_use]
pub fn with_guide_undone(
    fields: Option<&Map<String, Value>>,
    hidden: Option<Option<String>>,
) -> Value {
    let mut s = Started::of(fields);
    s.done.remove("guide");
    if let Some(hidden) = hidden {
        s.hidden = hidden;
    }
    s.to_value()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn web() -> StartDevice {
        StartDevice {
            notifications: true,
            ready: true,
            ..StartDevice::default()
        }
    }

    fn app_local() -> StartDevice {
        StartDevice {
            local: true,
            native: true,
            ..web()
        }
    }

    fn cx_at(iso: &str) -> Cx {
        super::super::cx::fallback_cx(iso.parse::<jiff::Timestamp>().unwrap().as_millisecond())
    }

    fn started(v: &Value) -> Started {
        Started::of(json!({ "started": v }).as_object())
    }

    #[test]
    fn offers_a_desktop_browser_with_an_account_the_phone_and_the_extension() {
        assert_eq!(
            steps_for(&web()),
            [
                "task",
                "showcase",
                "phone",
                "reminders",
                "date",
                "extension",
                "import"
            ]
        );
    }

    #[test]
    fn starts_local_mode_in_the_app_with_the_tour_then_backups_and_import() {
        assert_eq!(
            steps_for(&app_local()),
            ["task", "showcase", "reminders", "date", "backup", "import"]
        );
        let synced = StartDevice {
            sync: true,
            ..app_local()
        };
        assert_eq!(
            steps_for(&synced),
            [
                "task",
                "showcase",
                "reminders",
                "date",
                "devices",
                "backup",
                "import"
            ]
        );
        // A browser in local mode never backs up by itself; the desktop app does.
        let browser = StartDevice {
            local: true,
            ..web()
        };
        assert!(!steps_for(&browser).contains(&"backup"));
        assert!(
            steps_for(&StartDevice {
                desktop: true,
                ..browser
            })
            .contains(&"backup")
        );
    }

    #[test]
    fn leaves_out_what_the_shell_cannot_open_yet() {
        let d = StartDevice {
            offers: Some(vec!["reminders".into(), "date".into()]),
            ..app_local()
        };
        assert_eq!(steps_for(&d), ["task", "reminders", "date"]);
        let quiet = StartDevice {
            notifications: false,
            ..d
        };
        assert_eq!(steps_for(&quiet), ["task", "date"]);
    }

    #[test]
    fn ticks_steps_off_by_what_they_ask_for() {
        let f = Facts {
            app: true,
            ..Facts::default()
        };
        assert!(done_now("phone", &f, &web()));
        assert!(done_now("phone", &Facts::default(), &app_local()));
        let phone = StartDevice {
            mobile: Some("ios".into()),
            home_screen: true,
            ..web()
        };
        assert!(done_now("phone", &Facts::default(), &phone));
        assert!(!done_now("phone", &Facts::default(), &web()));
        let on = StartDevice {
            notifications_on: true,
            backups: true,
            ..web()
        };
        assert!(done_now("reminders", &Facts::default(), &on));
        assert!(done_now("backup", &Facts::default(), &on));
        let all = Facts {
            tasks: true,
            dated: true,
            showcase: true,
            app: true,
            extension: true,
        };
        assert!(!done_now("devices", &all, &on));
        assert!(!done_now("import", &all, &on));
        assert!(done_now("date", &all, &on));
    }

    #[test]
    fn keeps_a_step_done_once_and_a_skipped_one_in_the_list() {
        let s = started(
            &json!({ "done": { "date": "2026-11-01T09:00:00Z" }, "skipped": { "import": "2026-11-01T09:00:00Z" } }),
        );
        let rows = step_states(&["task", "date", "import"], &s, |id| id == "task");
        let states: Vec<&str> = rows.iter().map(|r| r.state.as_str()).collect();
        assert_eq!(states, ["done", "done", "skipped"]);
        // Skipped, then done after all: done.
        let rows = step_states(&["import"], &s, |_| true);
        assert_eq!(rows[0].state, "done");
    }

    #[test]
    fn leaves_out_what_was_done_by_itself_before_the_first_task() {
        let s = started(&json!({ "done": {
            "reminders": "2026-11-01T08:00:00Z",
            "task": "2026-11-01T09:00:00Z",
            "date": "2026-11-01T09:05:00Z",
        } }));
        let rows = shown_steps(
            step_states(&["task", "date", "reminders", "import"], &s, |_| false),
            &s,
        );
        let ids: Vec<&str> = rows.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, ["task", "date", "import"]);
        // Done now but not recorded yet: shown.
        let none = Started::default();
        assert_eq!(
            shown_steps(
                step_states(&["task", "reminders"], &none, |id| id == "reminders"),
                &none
            )
            .len(),
            2
        );
    }

    #[test]
    fn the_backup_card_follows_the_order_later_and_the_safety_net() {
        let cx = cx_at("2026-11-20T10:00:00Z");
        let d = app_local();
        assert_eq!(
            card_step(&["date", "backup", "import"], 4, 4, &d, &cx).as_deref(),
            Some("date")
        );
        assert_eq!(
            card_step(&["backup", "import"], 4, 4, &d, &cx).as_deref(),
            Some("backup")
        );
        assert_eq!(card_step(&[], 4, 4, &d, &cx), None);
        let later = StartDevice {
            later_at: Some(4),
            net_shown: true,
            ..app_local()
        };
        assert!(backup_held(4, &later));
        assert_eq!(
            card_step(&["backup", "import"], 4, 4, &later, &cx).as_deref(),
            Some("import")
        );
        assert_eq!(card_step(&["backup"], 4, 4, &later, &cx), None);
        assert_eq!(
            card_step(&["backup", "import"], 7, 7, &later, &cx).as_deref(),
            Some("backup")
        );
        // The net: two weeks or 30 tasks, over Later, once.
        #[expect(clippy::cast_possible_truncation, reason = "ms since 1970")]
        let now = cx.now as i64;
        let young = StartDevice {
            since: Some(now - BACKUP_NET_MS + 1),
            ..app_local()
        };
        assert!(!backup_net_due(4, &young, now));
        assert!(backup_net_due(
            4,
            &StartDevice {
                since: Some(now - BACKUP_NET_MS),
                ..app_local()
            },
            now
        ));
        let held = StartDevice {
            later_at: Some(BACKUP_NET_TASKS),
            ..app_local()
        };
        assert_eq!(
            card_step(&["date", "backup"], 30, 30, &held, &cx).as_deref(),
            Some("backup")
        );
        let shown = StartDevice {
            net_shown: true,
            ..held
        };
        assert_eq!(
            card_step(&["date", "backup"], 30, 30, &shown, &cx).as_deref(),
            Some("date")
        );
    }

    #[test]
    fn other_devices_waits_for_the_second_day_or_ten_own_tasks() {
        let day1 = "2026-11-20T09:00:00Z"
            .parse::<jiff::Timestamp>()
            .unwrap()
            .as_millisecond();
        let d = StartDevice {
            since: Some(day1),
            sync: true,
            ..app_local()
        };
        assert!(!devices_due(0, &d, &cx_at("2026-11-20T23:59:00Z")));
        assert!(devices_due(0, &d, &cx_at("2026-11-21T00:01:00Z")));
        assert!(!devices_due(
            DEVICES_TASKS - 1,
            &d,
            &cx_at("2026-11-20T09:00:00Z")
        ));
        assert!(devices_due(
            DEVICES_TASKS,
            &d,
            &cx_at("2026-11-20T09:00:00Z")
        ));
        let first = StartDevice {
            first_session: true,
            ..d.clone()
        };
        assert!(!devices_due(
            DEVICES_TASKS,
            &first,
            &cx_at("2026-11-20T23:00:00Z")
        ));
        assert!(devices_due(
            DEVICES_TASKS,
            &first,
            &cx_at("2026-11-21T08:00:00Z")
        ));
        assert!(devices_due(
            0,
            &StartDevice {
                since: None,
                ..d.clone()
            },
            &cx_at("2026-11-20T09:00:00Z")
        ));
        // Until due the next step is the card, but backups wait for its answer.
        let early = cx_at("2026-11-20T12:00:00Z");
        let later = cx_at("2026-11-21T12:00:00Z");
        assert_eq!(
            card_step(&["devices", "reminders"], 0, 0, &d, &early).as_deref(),
            Some("reminders")
        );
        assert_eq!(
            card_step(&["devices", "backup", "import"], 0, 0, &d, &early).as_deref(),
            Some("import")
        );
        assert_eq!(card_step(&["devices", "extension"], 0, 0, &d, &early), None);
        assert_eq!(
            card_step(&["devices", "extension"], 0, 0, &d, &later).as_deref(),
            Some("devices")
        );
        assert_eq!(card_step(&["devices", "backup"], 0, 0, &d, &early), None);
        assert_eq!(
            card_step(&["backup", "import"], 0, 0, &d, &later).as_deref(),
            Some("backup")
        );
        assert_eq!(
            card_step(&["devices", "backup"], 30, 30, &d, &early).as_deref(),
            Some("backup")
        );
    }

    #[test]
    fn writes_done_skipped_and_hidden_keeping_the_rest() {
        let fields =
            json!({ "started": { "done": { "task": "a" }, "skipped": {}, "hidden": null } });
        let f = fields.as_object();
        assert_eq!(with_done(f, &["task".into()], "b"), None);
        assert_eq!(with_done(f, &["nonsense".into()], "b"), None);
        let v = with_done(f, &["task".into(), "date".into()], "b").unwrap();
        assert_eq!(
            v,
            json!({ "done": { "task": "a", "date": "b" }, "skipped": {}, "hidden": null })
        );
        let v = with_skipped(f, "import", "c");
        assert_eq!(v["skipped"], json!({ "import": "c" }));
        assert_eq!(with_hidden(f, true, "d")["hidden"], json!("d"));
        assert_eq!(with_hidden(f, false, "d")["hidden"], Value::Null);
        // No settings record yet.
        assert_eq!(
            with_done(None, &["task".into()], "b").unwrap()["done"],
            json!({ "task": "b" })
        );
    }

    fn view(tasks: &[(&str, Value)]) -> ViewData {
        let mut v = ViewData::default();
        for (id, t) in tasks {
            v.tasks
                .insert((*id).to_owned(), t.as_object().unwrap().clone());
        }
        v
    }

    #[test]
    fn builds_the_card_and_what_to_record() {
        let cx = cx_at("2026-11-20T10:00:00Z");
        let d = StartDevice {
            offers: Some(vec!["reminders".into(), "date".into()]),
            ..app_local()
        };
        // No task yet: nothing shows, the steps wait for the first.
        let empty = build(&ViewData::default(), None, &cx, &d);
        assert!(!empty.begun && !empty.shown && empty.card.is_none());
        assert!(empty.fresh.is_empty());
        let v = view(&[
            ("a", json!({ "kind": "task" })),
            ("b", json!({ "kind": "task", "completedAt": "x" })),
        ]);
        let s = build(&v, None, &cx, &d);
        assert!(s.begun && s.shown);
        assert_eq!(s.fresh, ["task"]);
        assert_eq!(s.card.as_deref(), Some("reminders"));
        assert_eq!((s.done, s.open, s.steps.len()), (1, 2, 3));
        // What Later on the backup card keeps: every task counts, done ones too.
        assert_eq!(s.tasks, 2);
        assert_eq!(s.date_task.as_deref(), Some("a"));
        // Recorded and reminders skipped: the date is next; hidden: no card.
        let fields = json!({ "started": {
            "done": { "task": "2026-11-20T09:00:00Z" },
            "skipped": { "reminders": "2026-11-20T09:01:00Z" },
        } });
        let s = build(&v, fields.as_object(), &cx, &d);
        assert!(s.fresh.is_empty());
        assert_eq!(s.card.as_deref(), Some("date"));
        assert_eq!(s.done, 2);
        let hidden = json!({ "started": { "done": { "task": "x" }, "hidden": "y" } });
        let s = build(&v, hidden.as_object(), &cx, &d);
        assert!(s.hidden && !s.shown && s.card.is_none());
        // Not ready (never synced): nothing shows, nothing is recorded.
        let wait = StartDevice {
            ready: false,
            ..d.clone()
        };
        let s = build(&v, None, &cx, &wait);
        assert!(!s.shown && s.fresh.is_empty());
        // Everything done: nothing left, nothing shows.
        let on = StartDevice {
            notifications_on: true,
            ..d
        };
        let dated = view(&[("a", json!({ "kind": "task", "start": "2026-11-20" }))]);
        let s = build(&dated, None, &cx, &on);
        assert_eq!(s.open, 0);
        assert!(!s.shown && s.date_task.is_none());
    }

    #[test]
    fn backups_that_are_off_here_again_are_asked_for_again() {
        let cx = cx_at("2026-11-20T10:00:00Z");
        let v = view(&[("a", json!({ "kind": "task" }))]);
        // Turned on before the profile came to this phone from a backup, or back from a move.
        let fields = json!({ "started": { "done": { "task": "a", "backup": "b" } } });
        let off = StartDevice {
            offers: Some(vec!["backup".into()]),
            ..app_local()
        };
        let s = build(&v, fields.as_object(), &cx, &off);
        assert_eq!(s.card.as_deref(), Some("backup"));
        assert!(s.fresh.is_empty());
        let on = StartDevice {
            backups: true,
            ..off
        };
        let s = build(&v, fields.as_object(), &cx, &on);
        assert!(!s.shown && s.card.is_none());
    }

    #[test]
    fn the_key_reads_the_shells_device() {
        let key: super::super::ScreenKey = serde_json::from_value(json!({
            "screen": "start", "local": true, "native": true, "notifications": true,
            "offers": ["reminders"], "ready": true,
        }))
        .unwrap();
        let super::super::ScreenKey::Start { device } = key else {
            panic!("not Get started")
        };
        assert!(device.local && device.ready && !device.sync);
        assert_eq!(steps_for(&device), ["task", "reminders"]);
    }
}
