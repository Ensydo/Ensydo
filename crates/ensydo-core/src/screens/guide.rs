//! The guide for someone new, as the data has it (the web's `GuideBubble.svelte`, the parts that
//! read the view): the task the bubble talks about, and what the data says happened, which the
//! shell sends to [`crate::features::guide`] as is.

use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::start::Started;
use crate::features::guide::{Beat, State, Step};

/// The guide's task.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GuideTask {
    /// Its id.
    pub id: String,
    /// Its list.
    pub list_id: String,
    /// The list's name; none: the Inbox.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub list_name: Option<String>,
    /// It has a date or is someday: its date button is a chip.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub dated: bool,
    /// It repeats: ticked off, the next one shows.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub repeats: bool,
}

/// The guide's screen.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GuideScreen {
    /// A fresh account (no task yet, anywhere, and the guide never ran): send
    /// [`crate::features::guide::Event::Begin`].
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub begin: bool,
    /// What the data says happened: send it as [`crate::features::guide::Event::Step`]. Before
    /// [`Step::Elsewhere`] wait a moment, so a task added here has moved the guide on first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<Step>,
    /// The guide ended, here or on another device.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub over: bool,
    /// The task the guide is about, unless it's gone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task: Option<GuideTask>,
}

/// The guide's screen for `state` (none: not running here). Before the data is `ready` (a first
/// sync still to come) nothing is said: an account's tasks may be on their way.
#[must_use]
pub fn build(
    v: &ViewData,
    fields: Option<&Map<String, Value>>,
    state: Option<&State>,
    ready: bool,
) -> GuideScreen {
    let truthy = |t: &Map<String, Value>, k: &str| ensydo_kernel::js::truthy(t.get(k));
    let started = Started::of(fields);
    let over = started.guided();
    if !ready || over {
        return GuideScreen {
            over,
            ..GuideScreen::default()
        };
    }
    let Some(s) = state else {
        return GuideScreen {
            begin: v.tasks.is_empty() && !started.has_done("task"),
            ..GuideScreen::default()
        };
    };
    let (task, next) = if s.beat == Beat::Add {
        let back = find(v, s.lost.as_ref()).is_some_and(|(_, t)| !truthy(t, "deletedAt"));
        // (The trashed task it was about isn't one from elsewhere.)
        let other = || {
            v.tasks.iter().any(|(id, t)| {
                t.get("kind").and_then(Value::as_str) == Some("task")
                    && !truthy(t, "deletedAt")
                    && s.lost.as_ref() != Some(id)
            })
        };
        let next = if back {
            Some(Step::Found)
        } else if !s.again && other() {
            Some(Step::Elsewhere)
        } else {
            None
        };
        (None, next)
    } else {
        match find(v, s.task_id.as_ref()) {
            Some((_, t)) if s.beat.about_task() && truthy(t, "deletedAt") => {
                (None, Some(Step::Lost))
            }
            Some((id, t)) => {
                let done = s.beat.about_task() && truthy(t, "completedAt");
                (
                    Some(task_of(v, id, t)),
                    done.then(|| Step::Completed { id: id.clone() }),
                )
            }
            // Gone for good (deleted forever elsewhere). At the first step after adding it may
            // only not be in the view yet.
            None if s.beat.about_task() && s.beat != Beat::Open => (None, Some(Step::Lost)),
            None => (None, None),
        }
    };
    GuideScreen {
        begin: false,
        next,
        over,
        task,
    }
}

fn find<'a>(
    v: &'a ViewData,
    id: Option<&'a String>,
) -> Option<(&'a String, &'a Map<String, Value>)> {
    let id = id?;
    Some((id, v.tasks.get(id)?))
}

fn task_of(v: &ViewData, id: &str, t: &Map<String, Value>) -> GuideTask {
    let truthy = |k: &str| ensydo_kernel::js::truthy(t.get(k));
    let list_id = t.get("listId").and_then(Value::as_str).unwrap_or_default();
    let list = v.all_lists.get(list_id);
    GuideTask {
        id: id.to_owned(),
        list_id: list_id.to_owned(),
        list_name: list
            .filter(|l| !ensydo_kernel::js::truthy(l.fields.get("inbox")))
            .and_then(|l| l.fields.get("name"))
            .and_then(Value::as_str)
            .map(str::to_owned),
        dated: truthy("start") || truthy("someday"),
        repeats: truthy("repeat"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn view(tasks: &[(&str, Value)]) -> ViewData {
        ViewData {
            tasks: tasks
                .iter()
                .map(|(id, t)| ((*id).to_owned(), t.as_object().cloned().unwrap_or_default()))
                .collect(),
            ..ViewData::default()
        }
    }

    fn at(beat: Beat) -> State {
        State {
            beat,
            task_id: Some("t1".into()),
            ..State::first(false)
        }
    }

    #[test]
    fn begins_only_on_a_fresh_account_once_the_data_is_ready() {
        let none = view(&[]);
        assert!(build(&none, None, None, true).begin);
        assert!(!build(&none, None, None, false).begin);
        let one = view(&[("a", json!({"kind": "task"}))]);
        assert!(!build(&one, None, None, true).begin);
        for id in ["task", "guide"] {
            let fields = json!({"started": {"done": {id: "2026-12-01T00:00:00.000Z"}}});
            assert!(!build(&none, fields.as_object(), None, true).begin, "{id}");
        }
    }

    #[test]
    fn says_what_happened_to_the_guides_task() {
        let next = |t: Value, beat| build(&view(&[("t1", t)]), None, Some(&at(beat)), true).next;
        let done = json!({"kind": "task", "completedAt": "2026-12-01T00:00:00.000Z"});
        let gone = json!({"kind": "task", "deletedAt": "2026-12-01T00:00:00.000Z"});
        assert_eq!(next(json!({"kind": "task"}), Beat::Open), None);
        assert_eq!(
            next(done.clone(), Beat::Finish),
            Some(Step::Completed { id: "t1".into() })
        );
        assert_eq!(next(done, Beat::Routines), None);
        assert_eq!(next(gone.clone(), Beat::When), Some(Step::Lost));
        assert_eq!(next(gone, Beat::Calendar), None);
        // Written a moment ago and not in the view yet: not lost.
        assert_eq!(
            build(&view(&[]), None, Some(&at(Beat::Open)), true).next,
            None
        );
        // Later it was there, so it's gone for good.
        let none = |beat| build(&view(&[]), None, Some(&at(beat)), true).next;
        assert_eq!(none(Beat::Finish), Some(Step::Lost));
        assert_eq!(none(Beat::Calendar), None);
    }

    #[test]
    fn waiting_for_a_task_it_finds_the_trashed_one_back_or_one_from_elsewhere() {
        let waiting = State {
            lost: Some("t1".into()),
            ..State::first(false)
        };
        let next = |v: &ViewData, s: &State| build(v, None, Some(s), true).next;
        let gone = json!({"kind": "task", "deletedAt": "2026-12-01T00:00:00.000Z"});
        assert_eq!(next(&view(&[("t1", gone.clone())]), &waiting), None);
        let task = json!({"kind": "task"});
        assert_eq!(
            next(&view(&[("t1", task.clone())]), &waiting),
            Some(Step::Found)
        );
        let other = view(&[("t1", gone), ("t2", task)]);
        assert_eq!(next(&other, &waiting), Some(Step::Elsewhere));
        assert_eq!(next(&other, &State::first(true)), None);
        assert_eq!(
            next(
                &view(&[("n", json!({"kind": "note"}))]),
                &State::first(false)
            ),
            None
        );
    }
}
