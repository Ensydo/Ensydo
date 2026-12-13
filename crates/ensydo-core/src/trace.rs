//! Traces: inputs in, requests and views out, and replaying them (`crates/docs/core-pattern.md`,
//! "Tests, traces and replays"). Every host input reaches the core as an [`Input`], so the inputs
//! alone reproduce a run.
//!
//! A trace holds decrypted records: it is for tests and developer builds, never for logs.

use serde::{Deserialize, Serialize};

use crate::boundary::{Answer, CoreError, Request, RequestId, View};
use crate::core::{Core, Event};
use crate::features::sync::Secrets;

/// One call a shell makes into the core.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "input", rename_all = "camelCase")]
pub enum Input {
    /// [`Core::update`].
    Event(Event),
    /// [`Core::resolve`].
    Answer {
        /// The request answered.
        id: RequestId,
        /// The answer.
        answer: Answer,
    },
    /// [`Core::resolve_at`].
    AnswerAt {
        /// The request answered.
        id: RequestId,
        /// The time it came at (ms).
        now: i64,
        /// The answer.
        answer: Answer,
    },
}

/// One input and what the core did with it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Step {
    /// What went in.
    pub input: Input,
    /// What came out.
    pub output: Result<Vec<Request>, CoreError>,
    /// The view after it.
    pub view: View,
}

impl Core {
    /// Makes the call `input` stands for, and returns it as a [`Step`].
    pub fn step(&mut self, input: Input) -> Step {
        let output = match &input {
            Input::Event(e) => Ok(self.update(e.clone())),
            Input::Answer { id, answer } => self.resolve(*id, answer.clone()),
            Input::AnswerAt { id, now, answer } => self.resolve_at(*id, *now, answer.clone()),
        };
        Step {
            input,
            output,
            view: self.view(),
        }
    }
}

/// Runs `inputs` through a fresh core.
pub fn run(inputs: impl IntoIterator<Item = Input>) -> Vec<Step> {
    let mut core = Core::new();
    inputs.into_iter().map(|i| core.step(i)).collect()
}

/// Runs `inputs` through a fresh core with `secrets` ([`Core::with_secrets`]).
pub fn run_with(secrets: Secrets, inputs: impl IntoIterator<Item = Input>) -> Vec<Step> {
    let mut core = Core::with_secrets(secrets);
    inputs.into_iter().map(|i| core.step(i)).collect()
}

/// Where a replay went another way than its trace.
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
#[error("step {index} went another way")]
pub struct Divergence {
    /// The step's index in the trace.
    pub index: usize,
    /// What the trace says.
    pub expected: Box<Step>,
    /// What the core did now.
    pub got: Box<Step>,
}

/// Runs a trace's inputs through a fresh core again.
///
/// # Errors
/// The first step whose output or view differs from the trace's.
pub fn replay(trace: &[Step]) -> Result<(), Divergence> {
    replay_in(Core::new(), trace)
}

/// Runs a trace's inputs through a fresh core with `secrets` again: the secrets aren't in the
/// trace, so a replay is given the ones the run had.
///
/// # Errors
/// The first step whose output or view differs from the trace's.
pub fn replay_with(secrets: Secrets, trace: &[Step]) -> Result<(), Divergence> {
    replay_in(Core::with_secrets(secrets), trace)
}

fn replay_in(mut core: Core, trace: &[Step]) -> Result<(), Divergence> {
    for (index, expected) in trace.iter().enumerate() {
        let got = core.step(expected.input.clone());
        if &got != expected {
            return Err(Divergence {
                index,
                expected: Box::new(expected.clone()),
                got: Box::new(got),
            });
        }
    }
    Ok(())
}
