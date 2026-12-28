//! Paid sync's plan on a native app (VGdZPQAR): what the server says of this account's plan
//! (`GET /api/me`'s `plan` and `trialOpen`, `PlanInfo` in the server's `billing.rs`) and what it
//! offers (`GET /api/instance`'s `billing`), as the banners after a sync (the web's
//! `plan-notices.ts`) and Settings › Plan (`PlanSettings.svelte`, read only), and the free trial
//! started from there (`POST /api/billing/trial`, the web's `startTrialHere`).
//!
//! A server without billing shows nothing: no banner, no Plan in Settings. The native apps never
//! show prices or links to pay (the web's Play build: `billing.sells` false, no `play-billing`).
//!
//! What this start knows is kept here ([`Plan`]): the last `/api/me` and when, the server's
//! offer and the banners closed. Putting off the trial's offer and its end's banner is this
//! device's, in the store's meta ([`KEY`], the web's `localStorage`), which a sign-out clears.
//! Each event ends in one [`SyncOp::Done`] for [`Call::Plan`]: the banners and the page now.

use std::cell::RefCell;
use std::collections::BTreeSet;
use std::rc::{Rc, Weak};

use ensydo_kernel::sync::storage::StorageAdapter as _;
use ensydo_kernel::sync::transport::Method;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::boundary::{Effect, SyncOp};
use crate::feature::{Effects, PLATFORM};
use crate::features::account::api::Api;
use crate::features::sync::turns::Turns;
use crate::features::sync::{self, Call, Engine};

/// The meta key of the banners put off on this device (the web's `ensydo:sync-offer-later` and
/// `ensydo:trial-later`).
pub const KEY: &str = "planLater";
/// A day in ms.
const DAY_MS: f64 = 86_400_000.0;
/// `SOON_MS`: a free plan's end is near a week before it.
const SOON_MS: f64 = 7.0 * DAY_MS;
/// `TRIAL_SOON_MS`: the trial's banner, three days before its end.
const TRIAL_SOON_MS: f64 = 3.0 * DAY_MS;
/// `OFFER_LATER_MS`: ✕ on the trial's offer keeps it away a week.
const OFFER_LATER_MS: f64 = 7.0 * DAY_MS;
/// The plan is asked again this long after the last time (`planAfterSync`'s 10 minutes).
const STALE_MS: i64 = 10 * 60_000;
/// Or this long after, when what the sync saw doesn't fit it.
const MISFIT_MS: i64 = 60_000;

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// A sync went through (the web's `planAfterSync`): the plan is asked again when it's 10
    /// minutes old, or a minute when what the sync left out doesn't fit it; the server's offer
    /// once a start.
    Synced {
        /// The time (ms).
        now: i64,
    },
    /// Settings › Plan opened (`PlanSettings.svelte`'s `app.refreshMe()`): the plan as the server
    /// has it now.
    Read {
        /// The time (ms).
        now: i64,
    },
    /// A banner's ✕ (`onclose`): away until the next start; the trial's offer for a week and the
    /// trial's end until its last day, then once more (`putOffOffer`, `putOffTrial`). (The web's
    /// Later beside it shows only beside a button, which the trial's end has none of where nothing
    /// is sold: its ✕ is the same.)
    Close {
        /// The time (ms).
        now: i64,
        /// The banner's key ([`Notice::key`]).
        key: String,
    },
    /// Start the free trial (`startTrialHere`): `POST /api/billing/trial`, then the plan again.
    StartTrial {
        /// The time (ms).
        now: i64,
        /// Where it was started (`TRIAL_ENTRIES`: `settings`, `banner`).
        entry: String,
        /// The language of its mails (`en`, `de`); none: the server's.
        #[serde(default)]
        locale: Option<String>,
    },
}

/// `PlanInfo` (the server's `billing.rs`), read leniently.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanInfo {
    /// `month`, `year` or `free`.
    #[serde(default)]
    pub plan: String,
    /// `active`, `past_due` or `paused`.
    #[serde(default)]
    pub status: String,
    /// Paid through, or free until (ISO); none: free for good.
    #[serde(default)]
    pub until: Option<String>,
    /// The lists this account owns sync now.
    #[serde(default)]
    pub syncs: bool,
    /// Given by an admin, not bought.
    #[serde(default)]
    pub given: bool,
    /// `web` or `google_play`: where a bought plan is billed.
    #[serde(default)]
    pub store: Option<String>,
    /// Cancelled: ends at `until`.
    #[serde(default)]
    pub ends: Option<bool>,
    /// A new account's free days.
    #[serde(default)]
    pub trial: Option<bool>,
    /// Free because this account runs the server.
    #[serde(default)]
    pub admin: Option<bool>,
    /// A trial that ended without a plan: when the server copy goes (ISO).
    #[serde(default)]
    pub deletes: Option<String>,
}

impl PlanInfo {
    fn trial(&self) -> bool {
        self.trial == Some(true)
    }

    /// Its times as this core reads them: one it can't (a year past 9999, say) is as none, so no
    /// text waits for a date it never gets.
    fn readable(mut self) -> Self {
        let read = |t: Option<String>| t.filter(|t| ms(parse(t)).is_some());
        self.until = read(self.until.take());
        self.deletes = read(self.deletes.take());
        self
    }
}

/// What `/api/me` says of the plan (`Me`'s `plan` and `trialOpen`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MePlan {
    /// `plan`: missing (none: the server has no billing), null (`Some(None)`: no plan) or the plan.
    pub plan: Option<Option<PlanInfo>>,
    /// With no plan, the free trial can still start.
    pub trial_open: bool,
}

/// `/api/me`'s answer as this feature reads it. A `plan` it can't read is as none known (no
/// billing): never a default plan, which would say sync is paused.
#[must_use]
pub fn me_plan(me: &Value) -> MePlan {
    let plan = me.get("plan").and_then(|p| {
        if p.is_null() {
            Some(None)
        } else {
            serde_json::from_value::<PlanInfo>(p.clone())
                .ok()
                .map(|p| Some(p.readable()))
        }
    });
    MePlan {
        plan,
        trial_open: me.get("trialOpen").and_then(Value::as_bool) == Some(true),
    }
}

/// What the server offers (`InstanceInfo['billing']`), the parts a native app shows.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Offer {
    /// `trialDays`: a new account's free days; 0: none.
    pub trial_days: i64,
    /// `trialKeepDays`: how long the server copy stays after a trial ended without a plan.
    pub trial_keep_days: i64,
}

/// `/api/instance`'s `billing` (`billing.load`): none when the server has no billing.
#[must_use]
pub fn offer(instance: &Value) -> Option<Offer> {
    let billing = instance.get("billing").filter(|b| b.is_object())?;
    let days = |k: &str| billing.get(k).and_then(Value::as_i64).unwrap_or(0).max(0);
    Some(Offer {
        trial_days: days("trialDays"),
        trial_keep_days: days("trialKeepDays"),
    })
}

/// Words: a message's name (`apps/web/messages`) and what it says, for the shell to say in its
/// language.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Said {
    /// The message's name.
    pub message: String,
    /// Its `{date}` (ms), said as `planDay` does ("1 Dec 2026").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub date: Option<i64>,
    /// Its `{days}`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub days: Option<i64>,
}

impl Said {
    fn of(message: &str) -> Self {
        Self {
            message: message.to_owned(),
            date: None,
            days: None,
        }
    }
    fn on(message: &str, date: f64) -> Self {
        Self {
            date: ms(date),
            ..Self::of(message)
        }
    }
    fn days(message: &str, days: i64) -> Self {
        Self {
            days: Some(days),
            ..Self::of(message)
        }
    }
}

/// A banner (`showPlanNotices`' `feedback.warn`): where the account stands, never a fault.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Notice {
    /// `plan-sync`, `plan-payment`, `plan-free-ends`, `plan-trial-ends` or `plan-shared`.
    pub key: String,
    /// Its title.
    pub message: Said,
    /// Its words under the title.
    pub detail: Said,
    /// An offer's tone (`tone: 'offer'`), else a problem's.
    pub offer: bool,
    /// Its button: `trial`, the free trial's offer (`notice_sync_offer_action`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
}

/// The free trial's days (`TrialDays.svelte`, `syncStatus`'s `trial`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrialDays {
    /// Days left (a day that has begun counts).
    pub left: i64,
    /// Its first day (ms).
    pub since: i64,
    /// Its end (ms).
    pub until: i64,
    /// How far through it is, in thousandths.
    pub progress: i64,
}

/// The free trial's button and its note (`trialOffer`, the Play build's).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrialOffer {
    /// The button (`sync_trial_go`).
    pub go: Said,
    /// Under it (`sync_trial_note_play`).
    pub note: Said,
}

/// Settings › Plan (`PlanSettings.svelte` where nothing is sold).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanPage {
    /// The plan's state, its parts said one after another with ` · ` (`status`).
    pub status: Vec<Said>,
    /// What it means (`desc`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub desc: Option<Said>,
    /// On the free trial: its days.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trial: Option<TrialDays>,
    /// On the free trial: what happens when it ends (`plan-trial-after`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<Said>,
    /// The free trial can start (`plan-trial-offer`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offer: Option<TrialOffer>,
}

/// How starting the trial ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TrialStart {
    /// It started: the shell syncs now.
    Started,
    /// The server gave none (`started: false`: used, unverified, …): the page shows the plan.
    Refused,
    /// The request failed (`trial_offer_failed`).
    Failed,
}

/// What [`Call::Plan`] carries: the plan as the app shows it now.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanView {
    /// The banners, in the web's order.
    pub notices: Vec<Notice>,
    /// Settings › Plan; none: the server has no billing (or hasn't said), and Settings leaves it
    /// out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page: Option<PlanPage>,
    /// [`Event::StartTrial`]'s end.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trial: Option<TrialStart>,
    /// A trial ended without a plan, and the server copy of the account's own lists goes then
    /// (ISO; none once it's past): until that day the shell fetches and holds their files
    /// ([`super::files::Event::BackupFiles`] with `own`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deletes: Option<String>,
}

/// What's kept in [`KEY`].
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Later {
    /// When the trial's offer was closed (`ensydo:sync-offer-later`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offer: Option<i64>,
    /// The trial's end put off: its `until` and the stage, `soon` or `last` (`ensydo:trial-later`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trial: Option<(String, String)>,
}

impl Later {
    /// Read from the meta value; anything unreadable is nothing put off.
    #[must_use]
    pub fn parse(value: Option<&str>) -> Self {
        value
            .and_then(|v| serde_json::from_str(v).ok())
            .unwrap_or_default()
    }

    /// `offerPutOff`.
    fn offer_put_off(&self, now: f64) -> bool {
        self.offer
            .is_some_and(|at| at > 0 && now - f(at) < OFFER_LATER_MS)
    }

    /// `trialLater`: the stage it was put off at, for this `until`.
    fn trial_later(&self, until: &str) -> Option<&str> {
        self.trial
            .as_ref()
            .filter(|(at, stage)| at == until && (stage == "soon" || stage == "last"))
            .map(|(_, stage)| stage.as_str())
    }

    /// `putOffTrial`.
    fn put_off_trial(&mut self, until: &str, now: f64) {
        let stage = if parse(until) - now < DAY_MS {
            "last"
        } else {
            "soon"
        };
        self.trial = Some((until.to_owned(), stage.to_owned()));
    }
}

/// `Date.parse` of an ISO time; NaN when unreadable.
fn parse(iso: &str) -> f64 {
    ensydo_kernel::repo::parse_date(iso)
}

/// A time in ms as a float, as JS has it.
#[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
fn f(ms: i64) -> f64 {
    ms as f64
}

/// A time in ms as an integer; none when it isn't one.
#[expect(
    clippy::cast_possible_truncation,
    reason = "a finite time in ms, < 2^53, truncated first"
)]
fn ms(at: f64) -> Option<i64> {
    (at.is_finite() && at.abs() < 8.64e15).then(|| at.trunc() as i64)
}

/// `syncStatus` (`trial-status.ts`), the parts a native app shows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SyncStatus {
    /// No plan, and the trial can start: its days.
    Offer(i64),
    /// On the trial.
    Trial(TrialDays),
    /// The trial ended without a plan.
    Paused,
}

/// `syncStatus(me, trialDays, now)`.
#[must_use]
pub fn sync_status(me: &MePlan, trial_days: i64, now: f64) -> Option<SyncStatus> {
    let plan = me.plan.as_ref()?;
    let Some(plan) = plan else {
        return (trial_days > 0 && me.trial_open).then_some(SyncStatus::Offer(trial_days));
    };
    if !plan.trial() {
        return None;
    }
    if !plan.syncs {
        return Some(SyncStatus::Paused);
    }
    let until_iso = plan.until.as_deref()?;
    let until = parse(until_iso);
    if until.is_nan() {
        return None;
    }
    let length = f(trial_days.max(1)) * DAY_MS;
    let since = until - length;
    let left = ((until - now) / DAY_MS).ceil().max(0.0);
    let progress = ((now - since) / length).clamp(0.0, 1.0);
    Some(SyncStatus::Trial(TrialDays {
        left: ms(left).unwrap_or(0),
        since: ms(since).unwrap_or(0),
        until: ms(until).unwrap_or(0),
        progress: ms((progress * 1000.0).round()).unwrap_or(0),
    }))
}

/// `showPlanNotices(me, paused, sells = false, now)`: the banners due, in their order
/// (`plan-sync`, `plan-payment`, `plan-free-ends`, `plan-trial-ends`, `plan-shared`), without
/// those `closed` this start.
#[must_use]
pub fn notices(
    me: &MePlan,
    paused: &[String],
    trial_days: i64,
    later: &Later,
    closed: &BTreeSet<String>,
    now: f64,
) -> Vec<Notice> {
    let mut want: Vec<Notice> = Vec::new();
    let notice = |key: &str, message: Said, detail: Said, offer: bool| Notice {
        key: key.to_owned(),
        message,
        detail,
        offer,
        action: None,
    };
    if let Some(plan) = &me.plan {
        let syncs = plan.as_ref().is_some_and(|p| p.syncs);
        if matches!(sync_status(me, trial_days, now), Some(SyncStatus::Offer(_))) {
            // No plan and the trial never used is an offer, not a problem.
            if !later.offer_put_off(now) {
                want.push(Notice {
                    action: Some("trial".to_owned()),
                    ..notice(
                        "plan-sync",
                        Said::of("notice_sync_offer"),
                        Said::days("notice_sync_offer_detail", trial_days),
                        true,
                    )
                });
            }
        } else if !syncs {
            // A trial that ended says when its server copy goes.
            let deletes = plan
                .as_ref()
                .filter(|p| p.trial())
                .and_then(|p| p.deletes.as_deref())
                .map(parse)
                .filter(|d| *d > now);
            let message = if plan.is_none() {
                "notice_sync_none"
            } else {
                "notice_sync_paused"
            };
            let detail = match deletes {
                Some(d) => Said::on("notice_trial_paused_play", d),
                None => Said::of("notice_sync_paused_play"),
            };
            // A trial that ended is an offer until its server copy's last day.
            let offer = plan.as_ref().is_some_and(PlanInfo::trial)
                && deletes.is_none_or(|d| d - now > DAY_MS);
            want.push(notice("plan-sync", Said::of(message), detail, offer));
        } else if let Some(p) = plan
            && p.trial()
            && let Some(until) = p.until.as_deref()
        {
            // The trial's end is near. Closed, it comes back once, on its last day.
            let at = parse(until);
            let left = at - now;
            let put_off = later.trial_later(until);
            if left < TRIAL_SOON_MS
                && put_off != Some("last")
                && !(put_off == Some("soon") && left >= DAY_MS)
            {
                want.push(notice(
                    "plan-trial-ends",
                    Said::on("notice_trial_ends", at),
                    Said::of("notice_trial_ends_play"),
                    true,
                ));
            }
        } else if let Some(p) = plan
            && p.status == "past_due"
            && p.plan != "free"
        {
            want.push(notice(
                "plan-payment",
                Said::of("notice_payment_failed"),
                Said::of("notice_payment_failed_detail"),
                false,
            ));
        } else if let Some(p) = plan
            && p.plan == "free"
            && let Some(until) = p.until.as_deref()
            && parse(until) - now < SOON_MS
        {
            want.push(notice(
                "plan-free-ends",
                Said::on("notice_free_ends", parse(until)),
                Said::of("notice_free_ends_detail"),
                true,
            ));
        }
    }
    // Lists left out while this account's own plan syncs: someone else's shared list.
    let own_syncs = match &me.plan {
        None => true,
        Some(plan) => plan.as_ref().is_some_and(|p| p.syncs),
    };
    if !paused.is_empty() && own_syncs {
        want.push(notice(
            "plan-shared",
            Said::of("notice_shared_paused"),
            Said::of("notice_shared_paused_detail"),
            false,
        ));
    }
    want.retain(|n| !closed.contains(&n.key));
    want
}

/// Settings › Plan (`PlanSettings.svelte` without selling: `billing.sells` false, no Play
/// store); none without billing (`app.me?.plan !== undefined`).
#[must_use]
pub fn page(me: &MePlan, offer: Offer, now: f64) -> Option<PlanPage> {
    let plan = me.plan.as_ref()?;
    let status = sync_status(me, offer.trial_days, now);
    let mut page = PlanPage {
        status: plan_status(plan.as_ref()),
        desc: plan_desc(plan.as_ref()),
        trial: None,
        after: None,
        offer: None,
    };
    match status {
        Some(SyncStatus::Trial(days)) => {
            let kept = (offer.trial_keep_days > 0)
                .then(|| f(days.until) + f(offer.trial_keep_days) * DAY_MS);
            page.after = Some(match kept {
                Some(kept) => Said::on("plan_trial_after", kept),
                None => Said::of("plan_trial_after_short"),
            });
            page.trial = Some(days);
        }
        Some(SyncStatus::Offer(days)) => {
            page.offer = Some(TrialOffer {
                go: Said::days("sync_trial_go", days),
                note: Said::on("sync_trial_note_play", now + f(days) * DAY_MS),
            });
        }
        Some(SyncStatus::Paused) | None => {}
    }
    Some(page)
}

/// `status`: the plan's state.
fn plan_status(plan: Option<&PlanInfo>) -> Vec<Said> {
    let Some(plan) = plan else {
        return vec![Said::of("plan_none")];
    };
    let until = plan.until.as_deref().map(parse);
    // The Play build's trial: "Free until 1 Dec".
    if plan.trial()
        && plan.syncs
        && let Some(until) = until
    {
        return vec![Said::on("plan_free_until", until)];
    }
    if plan.plan == "free" {
        return vec![match until {
            Some(until) if plan.syncs => Said::on("plan_free_until", until),
            _ if plan.syncs => Said::of("plan_free"),
            _ => Said::of("plan_paused"),
        }];
    }
    if !plan.syncs {
        return vec![Said::of("plan_paused")];
    }
    if plan.status == "past_due" {
        return vec![Said::of("plan_past_due")];
    }
    let kind = Said::of(if plan.plan == "year" {
        "plan_year"
    } else {
        "plan_month"
    });
    match until {
        None => vec![kind],
        Some(until) => {
            let when = if plan.ends == Some(true) {
                "plan_ends"
            } else {
                "plan_renews"
            };
            vec![kind, Said::on(when, until)]
        }
    }
}

/// `desc`: what the plan means, without a Play store here (`play` null).
fn plan_desc(plan: Option<&PlanInfo>) -> Option<Said> {
    let Some(plan) = plan else {
        return Some(Said::of("plan_none_desc"));
    };
    if plan.trial() && plan.syncs {
        return Some(Said::of("plan_trial_play"));
    }
    // `manageWhere`: billed in Google Play, else the web's, which isn't said here.
    let in_play = plan.plan != "free" && plan.store.as_deref() == Some("google_play");
    if in_play && plan.syncs {
        return Some(Said::of(if plan.ends == Some(true) {
            "plan_ends_play"
        } else {
            "plan_paid_play"
        }));
    }
    if plan.admin == Some(true) && plan.syncs {
        return Some(Said::of("plan_free_admin"));
    }
    if plan.given && plan.syncs {
        return Some(Said::of("plan_free_given"));
    }
    (!plan.syncs).then(|| Said::of("plan_paused_desc"))
}

/// What this start knows (the web's `app.me`, `billing.offer`, `lastMe` and `closed`).
#[derive(Debug, Clone, Default)]
pub struct Plan {
    started: Rc<RefCell<Started>>,
    /// The reads and writes of [`KEY`], one after another.
    turns: Rc<Turns>,
}

/// [`Plan`]'s fields.
#[derive(Debug, Default)]
struct Started {
    /// The engine they're about: another (a sign-in) starts over.
    engine: Option<Weak<Engine>>,
    /// The last `/api/me`'s plan.
    me: Option<MePlan>,
    /// When it was asked.
    me_at: i64,
    /// The server's offer: none not known yet; `Some(None)`: no billing there.
    offer: Option<Option<Offer>>,
    /// Banners closed this start.
    closed: BTreeSet<String>,
}

/// Handles an [`Event`]: runs its flow on the host's executor.
pub fn update(plan: &Plan, host: &mut sync::Host, event: Event, fx: &mut Effects<'_>) {
    let now = match &event {
        Event::Synced { now }
        | Event::Read { now }
        | Event::Close { now, .. }
        | Event::StartTrial { now, .. } => *now,
    };
    // Closed at once: the view this ends with leaves it out.
    if let Event::Close { key, .. } = &event {
        plan.started.borrow_mut().closed.insert(key.clone());
    }
    let bridge = host.bridge();
    let api = Api::new(Rc::clone(&bridge));
    let plan = plan.clone();
    let (_, slot) = host.engine_handle();
    host.run_task(now, fx, move |engine| async move {
        let paused = bridge.paused.borrow().clone();
        let view = run(&plan, engine, &slot, &api, &event, &paused, now).await;
        vec![Effect::Sync(SyncOp::Done {
            call: Call::Plan {
                view: Box::new(view),
            },
            error: None,
        })]
    });
}

/// The flow: what it asks the server, what it puts off, then the view.
async fn run(
    plan: &Plan,
    engine: Option<Rc<Engine>>,
    slot: &Rc<RefCell<Option<Rc<Engine>>>>,
    api: &Api,
    event: &Event,
    paused: &[String],
    now: i64,
) -> PlanView {
    {
        let mut s = plan.started.borrow_mut();
        let same = match (&s.engine, &engine) {
            (Some(was), Some(is)) => was.upgrade().is_some_and(|was| Rc::ptr_eq(&was, is)),
            (None, None) => true,
            _ => false,
        };
        if !same {
            let closed = std::mem::take(&mut s.closed);
            *s = Started {
                engine: engine.as_ref().map(Rc::downgrade),
                ..Started::default()
            };
            // (What was closed just now stays closed.)
            if let Event::Close { key, .. } = event {
                s.closed.extend(closed.into_iter().filter(|k| k == key));
            }
        }
    }
    let store = engine.as_ref().map(|engine| Store {
        engine,
        slot,
        turns: &plan.turns,
    });
    let mut trial = None;
    match event {
        Event::Synced { .. } => {
            let (known, since, misfit) = {
                let s = plan.started.borrow();
                let misfit =
                    s.me.as_ref()
                        .and_then(|m| m.plan.as_ref())
                        .is_some_and(|p| {
                            let syncs = p.as_ref().is_some_and(|p| p.syncs);
                            let left_out = !paused.is_empty();
                            (syncs && left_out) || (p.is_some() && !syncs && !left_out)
                        });
                (s.me.clone(), now.saturating_sub(s.me_at), misfit)
            };
            let no_billing = known.as_ref().is_some_and(|m| m.plan.is_none());
            if !(no_billing && paused.is_empty()) {
                let stale = known.is_none() || since > STALE_MS || (misfit && since > MISFIT_MS);
                if stale {
                    refresh_me(plan, api, now).await;
                }
                load_offer(plan, api).await;
            }
        }
        Event::Read { .. } => {
            refresh_me(plan, api, now).await;
            load_offer(plan, api).await;
        }
        Event::Close { key, .. } => {
            let at = f(now);
            // (As shown before this ✕: the closed ones too.)
            let shown = current(plan, paused, &Later::default(), at, true);
            if let Some(n) = shown.iter().find(|n| &n.key == key)
                && let Some(store) = &store
            {
                let offer = n.action.as_deref() == Some("trial");
                let until = (n.key == "plan-trial-ends")
                    .then(|| trial_until(plan))
                    .flatten();
                let _ = store
                    .change(|l| {
                        if offer {
                            l.offer = Some(now);
                        }
                        if let Some(until) = &until {
                            l.put_off_trial(until, at);
                        }
                    })
                    .await;
            }
        }
        Event::StartTrial { entry, locale, .. } => {
            let mut body = Map::new();
            body.insert("platform".to_owned(), Value::from(PLATFORM));
            body.insert("entry".to_owned(), Value::from(entry.as_str()));
            if let Some(locale) = locale.as_deref().filter(|l| matches!(*l, "en" | "de")) {
                body.insert("locale".to_owned(), Value::from(locale));
            }
            let res = api
                .ok(Method::Post, "/billing/trial", Some(&Value::Object(body)))
                .await;
            trial = Some(match res {
                Ok(json) if json.get("started").and_then(Value::as_bool) == Some(true) => {
                    TrialStart::Started
                }
                Ok(_) => TrialStart::Refused,
                Err(_) => TrialStart::Failed,
            });
            refresh_me(plan, api, now).await;
            load_offer(plan, api).await;
        }
    }
    let later = match &store {
        Some(store) => store
            .change(|_| ())
            .await
            .map(|((), l)| l)
            .unwrap_or_default(),
        None => Later::default(),
    };
    let mut view = view(plan, paused, &later, f(now));
    view.trial = trial;
    view
}

/// The banners due now, from what this start knows; without those closed unless `all`.
fn current(plan: &Plan, paused: &[String], later: &Later, now: f64, all: bool) -> Vec<Notice> {
    let s = plan.started.borrow();
    let none = BTreeSet::new();
    let closed = if all { &none } else { &s.closed };
    match (&s.me, s.offer) {
        (Some(me), Some(Some(offer))) => notices(me, paused, offer.trial_days, later, closed, now),
        _ => Vec::new(),
    }
}

/// The view: nothing until the server has said it has billing.
fn view(plan: &Plan, paused: &[String], later: &Later, now: f64) -> PlanView {
    let notices = current(plan, paused, later, now, false);
    let s = plan.started.borrow();
    let page = match (&s.me, s.offer) {
        (Some(me), Some(Some(offer))) => page(me, offer, now),
        _ => None,
    };
    PlanView {
        notices,
        page,
        trial: None,
        deletes: s.me.as_ref().and_then(|me| goes(me, now)),
    }
}

/// When the server copy goes, while that's still ahead (the web's `files before deletion` step).
fn goes(me: &MePlan, now: f64) -> Option<String> {
    let deletes = me.plan.as_ref()?.as_ref()?.deletes.as_ref()?;
    (parse(deletes) > now).then(|| deletes.clone())
}

/// The running trial's end (`plan.until`), for putting its banner off.
fn trial_until(plan: &Plan) -> Option<String> {
    let s = plan.started.borrow();
    let p = s.me.as_ref()?.plan.as_ref()?.as_ref()?;
    p.trial().then(|| p.until.clone()).flatten()
}

/// `refreshMe`: the plan as the server has it now; offline, what was known stays.
async fn refresh_me(plan: &Plan, api: &Api, now: i64) {
    if let Ok(me) = api.ok(Method::Get, "/me", None).await {
        let mut s = plan.started.borrow_mut();
        s.me = Some(me_plan(&me));
        s.me_at = now;
    }
}

/// `billing.load`: the server's offer, once a start; offline, asked again next time.
async fn load_offer(plan: &Plan, api: &Api) {
    if plan.started.borrow().offer.is_some() {
        return;
    }
    if let Ok(info) = api.ok(Method::Get, "/instance", None).await {
        plan.started.borrow_mut().offer = Some(offer(&info));
    }
}

/// [`KEY`] in the store of the engine a flow started on.
struct Store<'a> {
    engine: &'a Rc<Engine>,
    /// The host's engine slot: a sign-out empties it (and then clears the meta).
    slot: &'a Rc<RefCell<Option<Rc<Engine>>>>,
    turns: &'a Turns,
}

impl Store<'_> {
    /// Reads [`KEY`] in its turn, lets `change` change it and writes it back when it changed;
    /// nothing is written once the engine was stopped (a sign-out).
    async fn change<T>(&self, change: impl FnOnce(&mut Later) -> T) -> Result<(T, Later), String> {
        let turn = self.turns.turn();
        turn.wait().await;
        let storage = &self.engine.storage;
        let value = storage.get_meta(KEY).await.map_err(|e| e.to_string())?;
        let open = self
            .slot
            .borrow()
            .as_ref()
            .is_some_and(|e| Rc::ptr_eq(e, self.engine));
        if !open {
            return Err("the engine isn't open".to_owned());
        }
        let mut later = Later::parse(value.as_deref());
        let before = later.clone();
        let out = change(&mut later);
        if later != before {
            let value = serde_json::to_string(&later).map_err(|e| e.to_string())?;
            storage
                .set_meta(KEY, &value)
                .await
                .map_err(|e| e.to_string())?;
        }
        Ok((out, later))
    }
}

#[cfg(test)]
mod tests {

    use super::*;
    use serde_json::json;

    const DAY: f64 = DAY_MS;

    fn plan(p: &Value) -> PlanInfo {
        let mut base = json!({
            "plan": "month", "status": "active", "until": "2026-12-01T00:00:00Z",
            "syncs": true, "given": false,
        });
        for (k, v) in p.as_object().unwrap() {
            base[k] = v.clone();
        }
        serde_json::from_value(base).unwrap()
    }
    fn me(p: Option<Option<PlanInfo>>) -> MePlan {
        MePlan {
            plan: p,
            trial_open: false,
        }
    }
    fn now() -> f64 {
        parse("2026-11-01T12:00:00Z")
    }
    fn keys(n: &[Notice]) -> Vec<&str> {
        n.iter().map(|n| n.key.as_str()).collect()
    }
    fn show(me: &MePlan, paused: &[&str], at: f64) -> Vec<Notice> {
        show_with(me, paused, 0, &Later::default(), at)
    }
    fn show_with(me: &MePlan, paused: &[&str], days: i64, later: &Later, at: f64) -> Vec<Notice> {
        let paused: Vec<String> = paused.iter().map(|s| (*s).to_owned()).collect();
        notices(me, &paused, days, later, &BTreeSet::new(), at)
    }
    fn iso(at: f64) -> String {
        ensydo_kernel::repo::iso_string(at).unwrap()
    }
    fn trial(until: f64, more: &Value) -> PlanInfo {
        let mut p = json!({"plan": "free", "trial": true, "until": iso(until)});
        for (k, v) in more.as_object().unwrap() {
            p[k] = v.clone();
        }
        plan(&p)
    }

    #[test]
    fn says_nothing_without_billing_or_while_the_plan_syncs() {
        assert!(show(&me(None), &[], now()).is_empty());
        assert!(show(&me(Some(Some(plan(&json!({}))))), &[], now()).is_empty());
    }

    #[test]
    fn says_the_lists_dont_sync_without_a_plan_never_with_a_link_to_pay() {
        let n = show(&me(Some(None)), &["l1"], now());
        // Its own lists are why: no second banner for them.
        assert_eq!(keys(&n), ["plan-sync"]);
        assert_eq!(n[0].message.message, "notice_sync_none");
        assert_eq!(n[0].action, None);
    }

    #[test]
    fn has_no_link_to_pay_where_nothing_is_sold() {
        let p = plan(&json!({"status": "paused", "syncs": false}));
        let n = show(&me(Some(Some(p))), &[], now());
        assert_eq!(n[0].key, "plan-sync");
        assert_eq!(n[0].detail.message, "notice_sync_paused_play");
        assert_eq!(n[0].action, None);
    }

    #[test]
    fn warns_of_a_failed_payment_and_a_free_plan_that_ends_within_a_week() {
        let n = show(
            &me(Some(Some(plan(&json!({"status": "past_due"}))))),
            &[],
            now(),
        );
        assert_eq!(keys(&n), ["plan-payment"]);
        assert!(!n[0].offer);
        let free = plan(&json!({"plan": "free", "given": true, "until": "2026-11-05T00:00:00Z"}));
        let n = show(&me(Some(Some(free))), &[], now());
        assert_eq!(keys(&n), ["plan-free-ends"]);
        assert_eq!(
            n[0].message,
            Said::on("notice_free_ends", parse("2026-11-05T00:00:00Z"))
        );
        let forever = plan(&json!({"plan": "free", "given": true, "until": null}));
        assert!(show(&me(Some(Some(forever))), &[], now()).is_empty());
    }

    #[test]
    fn names_a_shared_list_whose_owners_sync_is_paused() {
        let n = show(&me(Some(Some(plan(&json!({}))))), &["shared"], now());
        assert_eq!(keys(&n), ["plan-shared"]);
        assert_eq!(keys(&show(&me(None), &["shared"], now())), ["plan-shared"]);
    }

    #[test]
    fn stays_closed_until_the_next_start_once_closed() {
        let closed = BTreeSet::from(["plan-sync".to_owned()]);
        let n = notices(&me(Some(None)), &[], 0, &Later::default(), &closed, now());
        assert!(n.is_empty());
        let n = notices(
            &me(Some(None)),
            &[],
            0,
            &Later::default(),
            &BTreeSet::new(),
            now(),
        );
        assert_eq!(keys(&n), ["plan-sync"]);
    }

    #[test]
    fn asks_for_a_plan_three_days_before_the_trials_end_not_before() {
        let until = now() + 10.0 * DAY;
        let m = me(Some(Some(trial(until, &json!({})))));
        assert!(show(&m, &[], now()).is_empty());
        let n = show(&m, &[], until - 3.0 * DAY + 60_000.0);
        // Not the admin's "free sync ends" one.
        assert_eq!(keys(&n), ["plan-trial-ends"]);
        assert_eq!(n[0].message, Said::on("notice_trial_ends", until));
        assert_eq!(n[0].detail.message, "notice_trial_ends_play");
        assert!(n[0].offer);
        assert_eq!(n[0].action, None);
    }

    #[test]
    fn closed_it_comes_back_once_on_the_last_day() {
        let until = now() + 10.0 * DAY;
        let iso_until = iso(until);
        let m = me(Some(Some(trial(until, &json!({})))));
        let at = until - 2.0 * DAY;
        let mut later = Later::default();
        assert_eq!(
            keys(&show_with(&m, &[], 14, &later, at)),
            ["plan-trial-ends"]
        );
        later.put_off_trial(&iso_until, at);
        // A new start the next day: still put off.
        assert!(show_with(&m, &[], 14, &later, at + DAY / 2.0).is_empty());
        // The last day: once more; put off then, it stays away.
        let last = until - DAY / 2.0;
        assert_eq!(
            keys(&show_with(&m, &[], 14, &later, last)),
            ["plan-trial-ends"]
        );
        later.put_off_trial(&iso_until, last);
        assert!(show_with(&m, &[], 14, &later, until - DAY / 4.0).is_empty());
        // Another trial's end isn't put off.
        let other = Later {
            trial: Some(("2020-01-01T00:00:00.000Z".into(), "last".into())),
            ..Later::default()
        };
        assert_eq!(
            keys(&show_with(&m, &[], 14, &other, last)),
            ["plan-trial-ends"]
        );
    }

    #[test]
    fn says_when_the_server_copy_goes_once_the_trial_ended() {
        let deletes = now() + 5.0 * DAY;
        let ended = trial(
            now() - 2.0 * DAY,
            &json!({"syncs": false, "status": "paused", "deletes": iso(deletes)}),
        );
        let m = me(Some(Some(ended)));
        let n = show(&m, &[], now());
        assert_eq!(n[0].message.message, "notice_sync_paused");
        assert_eq!(n[0].detail, Said::on("notice_trial_paused_play", deletes));
        assert_eq!(n[0].action, None);
        // Once it's gone: the plain paused text.
        let n = show(&m, &[], now() + 6.0 * DAY);
        assert_eq!(n[0].detail.message, "notice_sync_paused_play");
    }

    #[test]
    fn offers_the_free_trial_calmly_away_for_a_week_once_closed() {
        let m = MePlan {
            plan: Some(None),
            trial_open: true,
        };
        let n = show_with(&m, &[], 14, &Later::default(), now());
        assert_eq!(keys(&n), ["plan-sync"]);
        assert_eq!(n[0].message.message, "notice_sync_offer");
        assert_eq!(n[0].detail, Said::days("notice_sync_offer_detail", 14));
        assert!(n[0].offer);
        assert_eq!(n[0].action.as_deref(), Some("trial"));
        // ✕: not for a week, then again.
        let later = Later {
            offer: ms(now()),
            ..Later::default()
        };
        assert!(show_with(&m, &[], 14, &later, now() + 6.0 * DAY).is_empty());
        assert_eq!(
            keys(&show_with(&m, &[], 14, &later, now() + 8.0 * DAY)),
            ["plan-sync"]
        );
        // No trial for this account (had one), or none on this server: the plan, as before.
        let had = me(Some(None));
        let n = show_with(&had, &[], 14, &Later::default(), now());
        assert_eq!(n[0].message.message, "notice_sync_none");
        let n = show_with(&m, &[], 0, &Later::default(), now());
        assert_eq!(n[0].message.message, "notice_sync_none");
    }

    #[test]
    fn a_trial_that_ended_is_an_offer_until_the_last_day_before_its_copy_goes() {
        let deletes = now() + 5.0 * DAY;
        let ended = trial(
            now() - 2.0 * DAY,
            &json!({"syncs": false, "status": "paused", "deletes": iso(deletes)}),
        );
        let m = me(Some(Some(ended)));
        assert!(show(&m, &[], now())[0].offer);
        assert!(!show(&m, &[], deletes - DAY / 2.0)[0].offer);
    }

    #[test]
    fn a_plan_it_cant_read_is_no_billing_known_not_a_paused_one() {
        let m = me_plan(&json!({"plan": {"plan": 7, "syncs": "yes"}}));
        assert_eq!(m.plan, None);
        assert!(show(&m, &[], now()).is_empty());
        // As a server without billing: a list left out is someone else's shared one, never "paused".
        assert_eq!(show(&m, &["l1"], now()), show(&me(None), &["l1"], now()));
        assert_eq!(keys(&show(&m, &["l1"], now())), ["plan-shared"]);
        assert_eq!(
            page(
                &m,
                Offer {
                    trial_days: 14,
                    trial_keep_days: 30
                },
                now()
            ),
            None
        );
    }

    #[test]
    fn a_time_it_cant_read_is_as_none_never_a_text_without_its_date() {
        let m = me_plan(
            &json!({"plan": {"plan": "free", "status": "active", "syncs": true,
            "trial": true, "until": "+010000-01-01T00:00:00.000Z",
            "deletes": "not a time"}}),
        );
        let p = m.plan.clone().unwrap().unwrap();
        assert_eq!((p.until, p.deletes), (None, None));
        let o = Offer {
            trial_days: 14,
            trial_keep_days: 30,
        };
        let pg = page(&m, o, now()).unwrap();
        for s in pg
            .status
            .iter()
            .chain(pg.desc.iter())
            .chain(pg.after.iter())
        {
            assert!(!s.message.ends_with("_until") || s.date.is_some(), "{s:?}");
        }
        for n in show(&m, &[], now()) {
            for s in [&n.message, &n.detail] {
                assert!(s.date.is_some() || !s.message.contains("ends"), "{s:?}");
            }
        }
        // A readable one stays.
        let m = me_plan(
            &json!({"plan": {"plan": "free", "trial": true, "syncs": true,
            "until": "2026-11-10T00:00:00Z"}}),
        );
        assert_eq!(
            m.plan.unwrap().unwrap().until.as_deref(),
            Some("2026-11-10T00:00:00Z")
        );
    }

    #[test]
    fn reads_me_and_the_instance() {
        assert_eq!(me_plan(&json!({"id": "u1"})).plan, None);
        let m = me_plan(&json!({"plan": null, "trialOpen": true}));
        assert_eq!(m.plan, Some(None));
        assert!(m.trial_open);
        let m = me_plan(
            &json!({"plan": {"plan": "year", "status": "active", "until": null,
            "syncs": true, "given": false, "store": "google_play"}}),
        );
        assert_eq!(
            m.plan.unwrap().unwrap().store.as_deref(),
            Some("google_play")
        );
        assert_eq!(offer(&json!({"billing": null})), None);
        assert_eq!(offer(&json!({})), None);
        assert_eq!(
            offer(
                &json!({"billing": {"prices": [], "sandbox": true, "trialDays": 14,
                "trialKeepDays": 30}})
            ),
            Some(Offer {
                trial_days: 14,
                trial_keep_days: 30
            })
        );
    }

    #[test]
    fn the_page_says_the_plan_as_the_play_build_does() {
        let o = Offer {
            trial_days: 14,
            trial_keep_days: 30,
        };
        assert_eq!(page(&me(None), o, now()), None);
        let none = page(&me(Some(None)), o, now()).unwrap();
        assert_eq!(none.status, [Said::of("plan_none")]);
        assert_eq!(none.desc, Some(Said::of("plan_none_desc")));
        assert_eq!(none.offer, None);
        let renews = page(&me(Some(Some(plan(&json!({}))))), o, now()).unwrap();
        assert_eq!(
            renews.status,
            [
                Said::of("plan_month"),
                Said::on("plan_renews", parse("2026-12-01T00:00:00Z"))
            ]
        );
        assert_eq!(renews.desc, None);
        let play = plan(&json!({"plan": "year", "store": "google_play", "ends": true}));
        let play = page(&me(Some(Some(play))), o, now()).unwrap();
        assert_eq!(play.status[0], Said::of("plan_year"));
        assert_eq!(play.status[1].message, "plan_ends");
        assert_eq!(play.desc, Some(Said::of("plan_ends_play")));
        for (p, status, desc) in [
            (json!({"status": "past_due"}), "plan_past_due", None),
            (
                json!({"syncs": false, "status": "paused"}),
                "plan_paused",
                Some("plan_paused_desc"),
            ),
            (
                json!({"plan": "free", "given": true, "until": null}),
                "plan_free",
                Some("plan_free_given"),
            ),
            (
                json!({"plan": "free", "admin": true, "until": null}),
                "plan_free",
                Some("plan_free_admin"),
            ),
        ] {
            let pg = page(&me(Some(Some(plan(&p)))), o, now()).unwrap();
            assert_eq!(pg.status, [Said::of(status)], "{p}");
            assert_eq!(pg.desc, desc.map(Said::of), "{p}");
        }
    }

    #[test]
    fn the_page_has_the_trials_days_or_its_offer() {
        let o = Offer {
            trial_days: 14,
            trial_keep_days: 30,
        };
        let until = now() + 10.0 * DAY;
        let pg = page(&me(Some(Some(trial(until, &json!({}))))), o, now()).unwrap();
        assert_eq!(pg.status, [Said::on("plan_free_until", until)]);
        assert_eq!(pg.desc, Some(Said::of("plan_trial_play")));
        let days = pg.trial.unwrap();
        assert_eq!(days.left, 10);
        assert_eq!(Some(days.since), ms(until - 14.0 * DAY));
        assert_eq!(days.progress, 286);
        assert_eq!(
            pg.after,
            Some(Said::on("plan_trial_after", until + 30.0 * DAY))
        );
        let short = Offer {
            trial_keep_days: 0,
            ..o
        };
        let pg = page(&me(Some(Some(trial(until, &json!({}))))), short, now()).unwrap();
        assert_eq!(pg.after, Some(Said::of("plan_trial_after_short")));
        let open = MePlan {
            plan: Some(None),
            trial_open: true,
        };
        let pg = page(&open, o, now()).unwrap();
        assert_eq!(
            pg.offer,
            Some(TrialOffer {
                go: Said::days("sync_trial_go", 14),
                note: Said::on("sync_trial_note_play", now() + 14.0 * DAY),
            })
        );
        assert_eq!(pg.trial, None);
    }
}
