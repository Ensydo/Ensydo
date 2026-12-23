//! The guide for someone new (X6hx668Y; VGdZPQAR), the native apps' (the web's `lib/guide.ts` and
//! `guide.svelte.ts`): the first minutes as seven beats, each one short bubble on the real screen
//! that goes as soon as it's done. Five on their own first task (add, open, its date, its ⋯ menu,
//! finish), then two in Browse: Routines and Calendar.
//!
//! It runs on the device it began on: where it stands is kept in the store's meta ([`KEY`]). Its
//! end, finished or skipped, is the synced `started.done.guide`, so no other device begins it
//! again; Get started takes over after it.
//!
//! Each event ends in one [`SyncOp::Done`] for [`Call::Guide`]: the state now, and how it ended if
//! it just did. What the data says (a fresh start, the task ticked off, trashed or back) is read
//! by the guide's screen ([`crate::screens::guide`]), whose `next` the shell sends back here.

use std::rc::Rc;

use ensydo_kernel::repo::iso_string;
use ensydo_kernel::repo::settings::{settings_fields, settings_record_id, update_settings};
use ensydo_kernel::sync::storage::StorageAdapter as _;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::sync::turns::Turns;
use crate::features::sync::{self, Call, Engine};
use crate::screens::start;

/// The meta key of where the guide stands on this device (the web's `ensydo:guide-beat`).
pub const KEY: &str = "guide";

/// One step of the guide (`BEATS`, in order).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Beat {
    /// Add a first task.
    Add,
    /// Open it.
    Open,
    /// Its date button.
    When,
    /// Its ⋯ menu.
    More,
    /// Tick it off.
    Finish,
    /// Routines, in Browse.
    Routines,
    /// Calendar, in Browse.
    Calendar,
}

impl Beat {
    /// About their own task: ticking it off ends these, its loss takes the guide back to adding
    /// one (`aboutTask`).
    #[must_use]
    pub fn about_task(self) -> bool {
        matches!(self, Self::Open | Self::When | Self::More | Self::Finish)
    }
}

/// Where the guide stands (`GuideState`).
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    /// The step.
    pub beat: Beat,
    /// The task it's about: the first one added while it runs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_id: Option<String>,
    /// Started again from Settings › Help: its end leaves Get started as it was.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub again: bool,
    /// The task it was about before that was trashed: Undo of the trash goes on with it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lost: Option<String>,
}

impl State {
    /// The first step, with no task yet.
    #[must_use]
    pub fn first(again: bool) -> Self {
        Self {
            beat: Beat::Add,
            task_id: None,
            again,
            lost: None,
        }
    }

    /// Read from the meta value; none when it holds nothing or a step there isn't any more
    /// (`kept`).
    #[must_use]
    pub fn parse(value: Option<&str>) -> Option<Self> {
        value.and_then(|v| serde_json::from_str(v).ok())
    }

    fn at(&self, beat: Beat) -> Self {
        Self {
            beat,
            ..self.clone()
        }
    }
}

/// What happened (`GuideEvent`, and the data's `lost` and `found`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Step {
    /// A task was added here.
    Added {
        /// The task.
        id: String,
    },
    /// A task was opened.
    Opened {
        /// The task.
        id: String,
    },
    /// The open task was closed.
    Closed {
        /// The date button's bubble was on screen (closed before that: it waits).
        #[serde(default)]
        saw: bool,
    },
    /// Got it on the bubble of `beat`, or a tap on what it points at.
    Ok {
        /// The step it answers: one the guide has left already changes nothing.
        beat: Beat,
    },
    /// Off to Routines or Calendar themselves: the guide is done.
    Went,
    /// A task was ticked off.
    Completed {
        /// The task.
        id: String,
    },
    /// Skip.
    Skip,
    /// The guide's task was trashed.
    Lost,
    /// The trashed task is back.
    Found,
    /// A first task came from elsewhere (another device, an import) while the guide waited for
    /// one: it stops without a word, and without ending it for the account.
    Elsewhere,
}

/// Where a [`Step`] leads.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum After {
    /// Goes on from here (the same state: nothing changed).
    On(State),
    /// Over, on every device.
    Over,
    /// Stopped on this device only.
    Stopped,
}

/// The state after `ev` (`step`, `lost`, `found`, `elsewhere`).
#[must_use]
pub fn step(s: &State, ev: &Step) -> After {
    let same = || After::On(s.clone());
    let to = |beat| After::On(s.at(beat));
    match ev {
        Step::Skip => After::Over,
        Step::Completed { id } if s.beat.about_task() && s.task_id.as_ref() == Some(id) => {
            to(Beat::Routines)
        }
        Step::Lost if s.beat.about_task() => After::On(State {
            beat: Beat::Add,
            task_id: None,
            again: s.again,
            lost: s.task_id.clone(),
        }),
        Step::Found if s.beat == Beat::Add && s.lost.is_some() => After::On(State {
            beat: Beat::Open,
            task_id: s.lost.clone(),
            again: s.again,
            lost: None,
        }),
        Step::Elsewhere if s.beat == Beat::Add && !s.again => After::Stopped,
        Step::Added { id } if s.beat == Beat::Add => After::On(State {
            beat: Beat::Open,
            task_id: Some(id.clone()),
            again: s.again,
            lost: None,
        }),
        Step::Opened { id } if s.beat == Beat::Open && s.task_id.as_ref() == Some(id) => {
            to(Beat::When)
        }
        // (Closed after its date button was seen: the ⋯ menu needs the open task, so on to finish.)
        Step::Closed { saw } => match s.beat {
            Beat::When if *saw => to(Beat::Finish),
            Beat::More => to(Beat::Finish),
            _ => same(),
        },
        Step::Ok { beat } if *beat == s.beat => match beat {
            Beat::When => to(Beat::More),
            Beat::More => to(Beat::Finish),
            Beat::Finish => to(Beat::Routines),
            Beat::Routines => to(Beat::Calendar),
            Beat::Calendar => After::Over,
            Beat::Add | Beat::Open => same(),
        },
        Step::Went if matches!(s.beat, Beat::Routines | Beat::Calendar) => After::Over,
        _ => same(),
    }
}

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// Where it stands (the app started, or the settings came from another device): one ended
    /// elsewhere goes, so a restart there doesn't wake an old step here (`tidy`).
    Load {
        /// The time (ms).
        now: i64,
    },
    /// A fresh start: the first step, unless it ran before (`begin`).
    Begin {
        /// The time (ms).
        now: i64,
    },
    /// Something happened (`send`); nothing while no guide runs here.
    Step {
        /// The time (ms).
        now: i64,
        /// What.
        step: Step,
    },
    /// Undo of Skip: the end taken back on every device, and on from the step it was at.
    Resume {
        /// The time (ms).
        now: i64,
        /// What [`Ended::undo`] gave.
        undo: Undo,
    },
    /// Settings › Help's Start again: from adding a task, and the week's offers can come again.
    Restart {
        /// The time (ms).
        now: i64,
    },
}

/// What Undo of Skip puts back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Undo {
    /// Where the guide stood.
    pub state: State,
    /// When Get started had been hidden (ISO), if it was.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hidden: Option<String>,
}

/// How the guide just ended.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ended {
    /// Skipped: the toast's Undo sends `undo` back.
    pub skipped: bool,
    /// Off to Routines or Calendar, where Get started isn't.
    pub away: bool,
    /// Back as it was before the end.
    pub undo: Undo,
}

/// Orders the events: each reads what the one before it wrote.
#[derive(Debug, Clone, Default)]
pub struct Guide {
    turns: Rc<Turns>,
}

/// What a run answers.
struct Ran {
    state: Option<State>,
    ended: Option<Ended>,
    /// The settings record, when it was written.
    wrote: Option<String>,
}

/// Handles an [`Event`] on the engine (its store and the settings record).
pub fn update(guide: &Guide, host: &mut sync::Host, event: Event, fx: &mut Effects<'_>) {
    let now = match &event {
        Event::Load { now }
        | Event::Begin { now }
        | Event::Step { now, .. }
        | Event::Resume { now, .. }
        | Event::Restart { now } => *now,
    };
    // Its place in the queue is taken now, in the order the events came in.
    let turn = guide.turns.turn();
    host.run_task(now, fx, move |engine| async move {
        let ran = match engine {
            Some(engine) => {
                turn.wait().await;
                run(&engine, event, now).await
            }
            None => Err("the engine isn't open".to_owned()),
        };
        let (ran, error) = match ran {
            Ok(ran) => (ran, None),
            Err(e) => (
                Ran {
                    state: None,
                    ended: None,
                    wrote: None,
                },
                Some(e),
            ),
        };
        let mut out = Vec::new();
        if let Some(id) = ran.wrote {
            out.push(Effect::Sync(SyncOp::Done {
                call: Call::Batch {
                    ids: vec![id],
                    undo: None,
                    undid: None,
                },
                error: None,
            }));
            out.push(Effect::Sync(SyncOp::PushSoon));
        }
        out.push(Effect::Sync(SyncOp::Done {
            call: Call::Guide {
                state: ran.state,
                ended: ran.ended,
            },
            error,
        }));
        out
    });
}

/// Whether `ev` added a note, not a task.
async fn is_note(engine: &Engine, ev: &Step) -> Result<bool, String> {
    let Step::Added { id } = ev else {
        return Ok(false);
    };
    let record = engine.storage.get(id).await.map_err(|e| e.to_string())?;
    Ok(record
        .and_then(|r| r.payload)
        .and_then(|p| p.get("fields")?.get("kind")?.as_str().map(|k| k == "note"))
        .unwrap_or(false))
}

/// The flow: the state after the event, kept and synced.
async fn run(engine: &Rc<Engine>, event: Event, now: i64) -> Result<Ran, String> {
    let e = |e: ensydo_kernel::sync::engine::EngineError| e.to_string();
    let storage = &engine.storage;
    let raw = storage.get_meta(KEY).await.map_err(|e| e.to_string())?;
    let kept = State::parse(raw.as_deref());
    let fields = settings_fields(engine.as_ref()).await.map_err(e)?;
    let fields = fields.as_ref();
    let over = start::Started::of(fields).guided();
    // Over here or on another device: what's kept goes.
    let running = kept.filter(|_| !over);
    let mut changes = Map::new();
    let mut ended = None;
    let state = match event {
        Event::Load { .. } => running,
        Event::Begin { .. } => running.or_else(|| (!over).then(|| State::first(false))),
        Event::Step { step: ev, .. } => match running {
            None => None,
            // A note isn't the task it asks for.
            Some(s) if is_note(engine, &ev).await? => Some(s),
            Some(s) => match step(&s, &ev) {
                After::On(next) => Some(next),
                After::Stopped => None,
                After::Over => {
                    #[expect(clippy::cast_precision_loss, reason = "ms since 1970")]
                    let at = iso_string(now as f64).map_err(|e| e.to_string())?;
                    changes.insert(
                        "started".to_owned(),
                        start::with_guide_done(fields, &at, s.again),
                    );
                    ended = Some(Ended {
                        skipped: ev == Step::Skip,
                        away: ev == Step::Went,
                        undo: Undo {
                            hidden: start::Started::of(fields).hidden_at().map(str::to_owned),
                            state: s,
                        },
                    });
                    None
                }
            },
        },
        Event::Resume { undo, .. } => {
            changes.insert(
                "started".to_owned(),
                start::with_guide_undone(fields, Some(undo.hidden)),
            );
            Some(undo.state)
        }
        Event::Restart { .. } => {
            changes.insert("started".to_owned(), start::with_guide_undone(fields, None));
            if let Some(seen) = fields
                .and_then(|f| f.get("tipsSeen"))
                .and_then(Value::as_object)
                .filter(|seen| seen.keys().any(|k| k.starts_with("offer-")))
            {
                let left: Map<String, Value> = seen
                    .iter()
                    .filter(|(k, _)| !k.starts_with("offer-"))
                    .map(|(k, v)| (k.clone(), v.clone()))
                    .collect();
                changes.insert("tipsSeen".to_owned(), Value::Object(left));
            }
            Some(State::first(true))
        }
    };
    // The synced end first: were the app killed in between, the kept step is tidied away.
    let wrote = if changes.is_empty() {
        None
    } else {
        update_settings(engine.as_ref(), &changes)
            .await
            .map_err(e)?;
        Some(settings_record_id(engine.as_ref()).await.map_err(e)?)
    };
    let value = match &state {
        Some(s) => serde_json::to_string(s).map_err(|e| e.to_string())?,
        None => String::new(),
    };
    if raw.unwrap_or_default() != value {
        storage
            .set_meta(KEY, &value)
            .await
            .map_err(|e| e.to_string())?;
    }
    Ok(Ran {
        state,
        ended,
        wrote,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(beat: Beat) -> State {
        State {
            task_id: Some("t1".into()),
            ..State::first(false)
        }
        .at(beat)
    }

    fn on(s: &State, ev: &Step) -> Beat {
        match step(s, ev) {
            After::On(s) => s.beat,
            other => panic!("over: {other:?}"),
        }
    }

    #[test]
    fn goes_through_the_seven_steps_and_ends() {
        let id = || "t1".to_owned();
        let mut s = State::first(false);
        for (ev, beat) in [
            (Step::Added { id: id() }, Beat::Open),
            (Step::Opened { id: id() }, Beat::When),
            (Step::Ok { beat: Beat::When }, Beat::More),
            (Step::Ok { beat: Beat::More }, Beat::Finish),
            (Step::Completed { id: id() }, Beat::Routines),
            (
                Step::Ok {
                    beat: Beat::Routines,
                },
                Beat::Calendar,
            ),
        ] {
            let After::On(next) = step(&s, &ev) else {
                panic!("over at {ev:?}")
            };
            assert_eq!(next.beat, beat);
            assert_eq!(next.task_id.as_deref(), Some("t1"));
            s = next;
        }
        let last = Step::Ok {
            beat: Beat::Calendar,
        };
        assert_eq!(step(&s, &last), After::Over);
    }

    #[test]
    fn other_tasks_and_answers_to_an_earlier_step_change_nothing() {
        let other = || "t2".to_owned();
        assert_eq!(
            on(&at(Beat::Open), &Step::Opened { id: other() }),
            Beat::Open
        );
        assert_eq!(
            on(&at(Beat::Finish), &Step::Completed { id: other() }),
            Beat::Finish
        );
        assert_eq!(
            on(&at(Beat::Finish), &Step::Ok { beat: Beat::When }),
            Beat::Finish
        );
        assert_eq!(on(&at(Beat::Finish), &Step::Went), Beat::Finish);
        assert_eq!(on(&at(Beat::Open), &Step::Elsewhere), Beat::Open);
    }

    #[test]
    fn closed_before_its_date_button_was_seen_waits_there() {
        assert_eq!(
            on(&at(Beat::When), &Step::Closed { saw: false }),
            Beat::When
        );
        assert_eq!(
            on(&at(Beat::When), &Step::Closed { saw: true }),
            Beat::Finish
        );
        assert_eq!(
            on(&at(Beat::More), &Step::Closed { saw: false }),
            Beat::Finish
        );
    }

    #[test]
    fn a_trashed_task_goes_back_to_adding_and_its_undo_goes_on_with_it() {
        let After::On(lost) = step(&at(Beat::Finish), &Step::Lost) else {
            panic!("over")
        };
        assert_eq!((lost.beat, lost.task_id.clone()), (Beat::Add, None));
        let After::On(back) = step(&lost, &Step::Found) else {
            panic!("over")
        };
        assert_eq!((back.beat, back.task_id), (Beat::Open, Some("t1".into())));
    }

    #[test]
    fn a_task_from_elsewhere_stops_it_unless_started_again() {
        assert_eq!(step(&State::first(false), &Step::Elsewhere), After::Stopped);
        assert_eq!(
            step(&State::first(true), &Step::Elsewhere),
            After::On(State::first(true))
        );
    }

    #[test]
    fn a_kept_step_there_isnt_any_more_is_dropped() {
        assert_eq!(State::parse(Some(r#"{"beat":"where"}"#)), None);
        assert_eq!(State::parse(Some("")), None);
        assert_eq!(
            State::parse(Some(r#"{"beat":"open","taskId":"t1"}"#)),
            Some(at(Beat::Open))
        );
    }
}
