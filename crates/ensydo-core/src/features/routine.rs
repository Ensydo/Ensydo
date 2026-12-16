//! Checking a routine in: what the web's `HabitUi` writes (`workspace/habits.svelte.ts` `tap`,
//! `checkin`, `credit`, and `RoutineAsk.svelte`'s and `RoutineAmount.svelte`'s buttons), through
//! the kernel's `setHabitDay` and `setCheckin`.
//!
//! The shell says what was tapped; the core works out the change ([`crate::screens::routine_taps`])
//! from the habit as stored when the check-in runs. Check-ins run first in first out, each after
//! the one before it is written, so taps in a row each see the last (the web's `withTaps`). Done
//! tells [`SyncOp::Done`] with [`Call::Checkin`]: what was written and its toast, or what the
//! tap asks first.

use std::cell::RefCell;
use std::rc::Rc;

use ensydo_kernel::merge::Obj;
use ensydo_kernel::repo::habits::{checkin_log_id, habit_of, set_checkin, set_habit_day};
use ensydo_kernel::sync::gate::Gate;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::sync::{self, Call, Engine};
use crate::screens::Screens;
use crate::screens::routine_taps::{self, Change, Plan};

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// A check-in of routine `id` on `date`, as `tap` says.
    Checkin {
        /// The habit's id.
        id: String,
        /// The day.
        date: String,
        /// The time (ms): the engine's clock.
        now: i64,
        /// What was tapped.
        tap: Tap,
    },
}

// Amounts come from JSON numbers, never NaN: equal to themselves.
impl Eq for Event {}

/// What was tapped.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "tap", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Tap {
    /// The ring (or a row's check): `tapPlan`.
    Ring,
    /// "Log a slip", asked first.
    Slip,
    /// "Who did it?" on someone else's turn: the user (`None`, or their own id) or a member.
    Who {
        /// Whom it's ticked off for.
        member: Option<String>,
    },
    /// A day of the Routines page's table (`HabitTable`): Avoid opens the Add sheet, a chore's
    /// today is the ring, a count or an amount adds a step, a plain day cycles.
    TableDay,
    /// A day of the details' month calendar (`HabitHistory` `dayTap`): a plain once-a-day day
    /// cycles (done, skipped, nothing); a count, an amount or Avoid opens the Add sheet.
    Day,
    /// The Add sheet's minus and plus, and its +n: the day's amount moved by `by`.
    By {
        /// How much, in the unit (negative: less).
        by: f64,
    },
    /// The Add sheet's amount typed in.
    Set {
        /// The amount.
        count: f64,
    },
    /// The Add sheet's All: the day's goal.
    All,
    /// The details' minus: one step less, the skip kept.
    Less,
    /// The details' Skip today: the count kept.
    Skip,
    /// The Add sheet's Skip this day: nothing counted.
    SkipDay,
    /// "Who did it?" after "Done by you": whom the user's check-in is credited to.
    Credit {
        /// The member (`None`, or the user's own id: their own).
        member: Option<String>,
    },
    /// A toast's Undo: the day as it was, as [`Toast::undo`] gave it.
    Undo {
        /// The day as it was.
        change: Change,
    },
}

impl Eq for Tap {}

/// What a tap asks before it writes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "ask", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Ask {
    /// "Log a slip".
    Slip,
    /// "Sam's turn. Who did it?".
    Who {
        /// Whose turn it is.
        turn: String,
    },
    /// The day's Add sheet.
    Add,
}

/// A toast after the write.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ToastKind {
    /// "Done by you", with Change.
    DoneByYou,
    /// "Slip logged".
    SlipLogged,
}

/// A toast and its Undo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Toast {
    /// Which.
    pub kind: ToastKind,
    /// The day as it was: sent back as [`Tap::Undo`].
    pub undo: Change,
}

/// How a check-in ended.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "outcome",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Outcome {
    /// Written; with a toast to show.
    Written {
        /// The toast, if any.
        toast: Option<Toast>,
    },
    /// Nothing written: the tap asks first.
    Asked {
        /// What it asks.
        ask: Ask,
    },
    /// Nothing to write (a routine the user only watches).
    Nothing,
}

/// The feature's state: the last check-in's gate, shut until it's written or has failed.
#[derive(Default)]
pub struct Checkins {
    last: RefCell<Option<Gate>>,
}

impl std::fmt::Debug for Checkins {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Checkins")
            .field(
                "waiting",
                &self.last.borrow().as_ref().is_some_and(Gate::is_shut),
            )
            .finish()
    }
}

impl Checkins {
    /// The next turn in the queue: taken now, in the order the events came in.
    pub(crate) fn turn(&self) -> Turn {
        let mine = Gate::default();
        mine.shut();
        let before = self.last.replace(Some(mine.clone()));
        Turn {
            _over: Over(mine),
            before,
        }
    }
}

/// A check-in's place in the queue (a reminder's Done on a routine takes one too): wait for the
/// one before it, and the next one goes on once this is dropped, however it ends.
pub(crate) struct Turn {
    _over: Over,
    before: Option<Gate>,
}

impl Turn {
    /// Waits until the check-in before it is written or has failed.
    pub(crate) async fn wait(&self) {
        if let Some(before) = &self.before {
            before.wait().await;
        }
    }
}

/// Opens a check-in's gate when it's over, however it ends.
struct Over(Gate);

impl Drop for Over {
    fn drop(&mut self) {
        self.0.open();
    }
}

/// What a check-in runs with, read from the screens when it comes in.
struct Inputs {
    id: String,
    date: String,
    tap: Tap,
    me: String,
    today: String,
    people: Option<Vec<String>>,
}

/// Handles an [`Event`]: queues the check-in on the engine.
pub fn update(
    checkins: &Checkins,
    screens: &Screens,
    host: &mut sync::Host,
    event: Event,
    fx: &mut Effects<'_>,
) {
    let Event::Checkin { id, date, now, tap } = event;
    let cx = screens.cx_at(now);
    let view = screens.view();
    let shown = view
        .habits
        .iter()
        .chain(&view.archived_habits)
        .find(|h| h.get("id").and_then(Value::as_str) == Some(id.as_str()));
    let list = shown
        .and_then(|h| h.get("listId"))
        .and_then(Value::as_str)
        .filter(|l| !l.is_empty());
    let watching = shown.is_some_and(|h| ensydo_kernel::js::truthy(h.get("watching")));
    let inputs = Inputs {
        people: list.and_then(|l| screens.list_people(l)),
        me: cx.me.clone().unwrap_or_default(),
        today: cx.today.clone(),
        id,
        date,
        tap,
    };
    let call = |outcome: Option<Outcome>, written: Vec<String>, i: &Inputs| Call::Checkin {
        id: i.id.clone(),
        date: i.date.clone(),
        outcome,
        written,
    };
    // Someone else's routine the user only watches: theirs to check off.
    if watching {
        fx.tell(Effect::Sync(SyncOp::Done {
            call: call(Some(Outcome::Nothing), Vec::new(), &inputs),
            error: None,
        }));
        return;
    }
    let turn = checkins.turn();
    host.run_task(now, fx, move |engine| async move {
        turn.wait().await;
        let done = match engine {
            Some(engine) => checkin(engine, &inputs).await,
            None => Err("the engine isn't open".to_owned()),
        };
        match done {
            Ok((outcome, written)) => {
                let wrote = !written.is_empty();
                let mut out = vec![Effect::Sync(SyncOp::Done {
                    call: call(Some(outcome), written, &inputs),
                    error: None,
                })];
                if wrote {
                    out.push(Effect::Sync(SyncOp::PushSoon));
                }
                out
            }
            Err(error) => vec![Effect::Sync(SyncOp::Done {
                call: call(None, Vec::new(), &inputs),
                error: Some(error),
            })],
        }
    });
}

/// The day of the stored habit, as the toast's Undo writes it back: its count and skip, and
/// (for "Done by you") whom the user's own was for.
fn day_as_it_was(h: &Obj, date: &str, me: &str, with_for: bool) -> Change {
    let day = h
        .get("data")
        .and_then(|d| d.get("checkins"))
        .and_then(|c| c.get(date));
    let count = day
        .and_then(|d| d.get("count"))
        .and_then(Value::as_f64)
        .unwrap_or(0.0);
    let skipped = ensydo_kernel::js::truthy(day.and_then(|d| d.get("skipped")));
    let was_for = h
        .get("byPerson")
        .and_then(|b| b.get(me))
        .and_then(|d| d.get(date))
        .and_then(|d| d.get("for"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    Change {
        count,
        skipped,
        for_user: with_for.then_some(was_for),
    }
}

/// `member` as `for` takes it: the user's own is `null`.
fn credit_of(member: Option<String>, me: &str) -> Option<String> {
    member.filter(|m| m != me)
}

/// Runs a check-in: how it ended, and the records it wrote.
async fn checkin(engine: Rc<Engine>, i: &Inputs) -> Result<(Outcome, Vec<String>), String> {
    let h = habit_of(&engine, &i.id)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("No habit {}", i.id))?;
    let date = i.date.as_str();
    let me = i.me.as_str();
    let kind = h
        .get("routine")
        .and_then(|r| r.get("kind"))
        .and_then(Value::as_str)
        .unwrap_or("build")
        .to_owned();
    let ring = |h: &Obj| match routine_taps::tap_plan(h, date, me, i.people.as_deref()) {
        Plan::AskSlip => Err(Ask::Slip),
        Plan::AskWho { turn } => Err(Ask::Who { turn }),
        Plan::Write { change, toast } => Ok((
            change,
            toast.then(|| Toast {
                kind: ToastKind::DoneByYou,
                undo: day_as_it_was(h, date, me, true),
            }),
        )),
    };
    let (amount, _) = routine_taps::day_of(&h, date);
    let planned = match &i.tap {
        Tap::Ring => ring(&h),
        Tap::TableDay if kind == "avoid" => Err(Ask::Add),
        Tap::TableDay if kind == "chore" && date == i.today => ring(&h),
        Tap::TableDay => Ok((routine_taps::table_change(&h, date), None)),
        Tap::Day => match routine_taps::day_tap(&h, date) {
            routine_taps::DayTap::Edit => Err(Ask::Add),
            routine_taps::DayTap::Write { change } => Ok((change, None)),
        },
        Tap::Slip => Ok((
            routine_taps::tap_change(&h, date),
            Some(Toast {
                kind: ToastKind::SlipLogged,
                undo: day_as_it_was(&h, date, me, false),
            }),
        )),
        Tap::Who { member } => {
            let mut change = routine_taps::tap_change(&h, date);
            change.for_user = Some(credit_of(member.clone(), me));
            Ok((change, None))
        }
        Tap::By { by } => Ok((routine_taps::set_to(amount + by), None)),
        Tap::Set { count } => Ok((routine_taps::set_to(*count), None)),
        Tap::All => Ok((routine_taps::set_to(routine_taps::need_of(&h, date)), None)),
        Tap::Less => Ok((routine_taps::less(&h, date), None)),
        Tap::Skip => Ok((routine_taps::skip_keeping(&h, date), None)),
        Tap::SkipDay => Ok((routine_taps::skip_day(&h, date), None)),
        Tap::Undo { change } => Ok((change.clone(), None)),
        Tap::Credit { member } => {
            // Only `for` changes; the count stays (`credit`: `setCheckin`, not `setHabitDay`).
            let mut only = Obj::new();
            only.insert("for".into(), json!(credit_of(member.clone(), me)));
            set_checkin(&engine, &i.id, date, &only)
                .await
                .map_err(|e| e.to_string())?;
            return Ok((Outcome::Written { toast: None }, logged(&engine, i).await?));
        }
    };
    let (change, toast) = match planned {
        Ok(p) => p,
        Err(ask) => return Ok((Outcome::Asked { ask }, Vec::new())),
    };
    set_habit_day(&engine, &h, date, &change.to_obj())
        .await
        .map_err(|e| e.to_string())?;
    Ok((Outcome::Written { toast }, logged(&engine, i).await?))
}

/// The habitLog a check-in wrote.
async fn logged(engine: &Engine, i: &Inputs) -> Result<Vec<String>, String> {
    checkin_log_id(engine, &i.id, &i.date)
        .await
        .map(|id| vec![id])
        .map_err(|e| e.to_string())
}
