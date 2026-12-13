//! Showing a list: read its records, keep its tasks in the model.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::boundary::{Answer, Effect, RequestId, StorageAnswer, StorageOp, ViewError};
use crate::core::{Model, OpenList};
use crate::feature::{Effects, WrongAnswer};
use crate::features::records;

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// Show this list's tasks.
    Open {
        /// The list's space id.
        space_id: String,
    },
}

/// What a request of this feature waits for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "for", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Waiting {
    /// The records of a list.
    Read {
        /// The list.
        space_id: String,
    },
}

/// Handles an [`Event`].
pub fn update(model: &mut Model, event: Event, fx: &mut Effects<'_>) {
    let Event::Open { space_id } = event;
    model.open = Some(OpenList {
        space_id: space_id.clone(),
        records: Vec::new(),
    });
    model.error = None;
    let read = StorageOp::BySpace {
        space_id: space_id.clone(),
    };
    fx.ask(
        Effect::Storage(read),
        crate::Waiting::List(Waiting::Read { space_id }),
    );
    fx.render();
}

/// Continues after storage answered a [`Waiting`]. An answer for a list that's no longer open
/// is dropped, a failure too.
///
/// # Errors
/// [`WrongAnswer`] when storage answered with something other than records.
pub fn resolve(
    model: &mut Model,
    waiting: Waiting,
    answer: Answer,
    fx: &mut Effects<'_>,
) -> Result<(), WrongAnswer> {
    let Waiting::Read { space_id } = waiting;
    let open = model.open.as_mut().filter(|o| o.space_id == space_id);
    match (open, answer) {
        (None, _) => return Ok(()),
        (Some(open), Answer::Storage(StorageAnswer::Records { records })) => {
            let read = records::tasks(records);
            open.records = records::newest(read, &open.records);
        }
        (Some(_), Answer::Failed { message }) => model.error = Some(ViewError::Shell { message }),
        (Some(_), Answer::Storage(_)) => {
            model.error = Some(wrong_answer());
            return Err(WrongAnswer);
        }
    }
    fx.render();
    Ok(())
}

/// The view's error for a wrong answer. Names no record: content never reaches a message.
pub(crate) fn wrong_answer() -> ViewError {
    ViewError::Shell {
        message: "storage answered with the wrong kind of answer".to_owned(),
    }
}

/// A read of `space_id`'s records is open: the view shows it loading.
#[must_use]
pub fn is_loading(waiting: &BTreeMap<RequestId, crate::Waiting>, space_id: &str) -> bool {
    waiting
        .values()
        .any(|w| matches!(w, crate::Waiting::List(Waiting::Read { space_id: s }) if s == space_id))
}
