//! Showing a list: read its records, keep its tasks in the model.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::boundary::{Answer, Effect, RequestId, StorageOp, ViewError};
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
        /// Which opening of it ([`OpenList::generation`]): opening s1, s2, s1 again drops the
        /// first read of s1.
        generation: u32,
    },
}

/// Handles an [`Event`].
pub fn update(model: &mut Model, event: Event, fx: &mut Effects<'_>) {
    let Event::Open { space_id } = event;
    let generation = model
        .open
        .as_ref()
        .map_or(0, |o| o.generation.wrapping_add(1));
    model.open = Some(OpenList {
        space_id: space_id.clone(),
        generation,
        records: Vec::new(),
    });
    model.error = None;
    let read = StorageOp::BySpace {
        space_id: space_id.clone(),
    };
    fx.ask(
        Effect::Storage(read),
        crate::Waiting::List(Waiting::Read {
            space_id,
            generation,
        }),
    );
    fx.render();
}

/// Continues after storage answered a [`Waiting`]. An answer for an opening that isn't the
/// current one is dropped, a failure too.
///
/// # Errors
/// [`WrongAnswer`] when storage answered with something other than records.
pub fn resolve(
    model: &mut Model,
    waiting: Waiting,
    answer: Answer,
    fx: &mut Effects<'_>,
) -> Result<(), WrongAnswer> {
    let Waiting::Read {
        space_id,
        generation,
    } = waiting;
    let open = model
        .open
        .as_mut()
        .filter(|o| o.space_id == space_id && o.generation == generation);
    match (open, answer) {
        // A read of an earlier opening: dropped, though its kind is still checked.
        (None, Answer::Records { .. } | Answer::Failed { .. }) => return Ok(()),
        (Some(open), Answer::Records { records }) => {
            // The newer record wins, then the list is filtered and sorted again: the known one
            // may have been deleted or moved.
            open.records = records::tasks(records::newest(records, &open.records));
        }
        (Some(_), Answer::Failed { message }) => model.error = Some(ViewError::Shell { message }),
        (None, _) => return Err(WrongAnswer),
        (Some(_), _) => {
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

/// The current opening of `open` is still being read: the view shows it loading.
#[must_use]
pub fn is_loading(waiting: &BTreeMap<RequestId, crate::Waiting>, open: &OpenList) -> bool {
    waiting.values().any(|w| {
        matches!(w, crate::Waiting::List(Waiting::Read { space_id, generation })
            if *space_id == open.space_id && *generation == open.generation)
    })
}
