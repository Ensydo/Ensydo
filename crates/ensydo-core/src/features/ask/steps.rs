//! Suggest steps' request and its answer (the web's `lib/ai/steps.ts`): a task, its list and the
//! steps it has go to the model, which suggests the next ones.

use std::collections::BTreeSet;

use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use serde_json::{Value, json};

use super::request::Prompt;
use crate::features::account::Sensitive;
use crate::screens::Cx;
use crate::screens::row::list_name;

/// The most steps kept of one answer.
pub const MAX_STEPS: usize = 8;
const BODY_CHARS: usize = 1500;
const STEP_CHARS: usize = 200;

/// The schema of the answer (`STEPS_SCHEMA`).
pub(super) fn schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["steps"],
        "properties": {
            "steps": {
                "type": "array",
                "description":
                    format!("The next steps, in order, at most {MAX_STEPS}: each a short task title"),
                "items": {"type": "string"},
            },
        },
    })
}

/// A task as it's asked about.
pub(super) struct Asked {
    /// What goes to the model.
    pub prompt: Prompt,
    /// The lists it's from, with their names: the task's, and its subtasks'.
    pub lists: Vec<(String, String)>,
    /// The steps it has: its subtasks and its checklist.
    pub has: Vec<String>,
}

pub(super) fn text<'a>(o: &'a Obj, key: &str) -> &'a str {
    o.get(key).and_then(Value::as_str).unwrap_or_default()
}

pub(super) fn one_line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// At most `max` characters of `s`, `…` for the rest.
pub(super) fn cut(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_owned();
    }
    let mut out: String = s.chars().take(max.saturating_sub(1)).collect();
    out.push('…');
    out
}

/// What to ask about task `id` (`stepsRequest`); none when there's no such task.
pub(super) fn ask(view: &ViewData, cx: &Cx, id: &str) -> Option<Asked> {
    let task = view.tasks.get(id)?;
    let list = text(task, "listId").to_owned();
    let subtasks: Vec<&Obj> = view
        .subtasks
        .get(id)
        .into_iter()
        .flatten()
        .filter_map(|sub| view.tasks.get(sub))
        .collect();
    let mut lists: BTreeSet<&str> = subtasks.iter().map(|s| text(s, "listId")).collect();
    lists.insert(&list);
    let titles: Vec<String> = subtasks
        .iter()
        .map(|s| one_line(text(s, "title")))
        .collect();
    let checklist: Vec<String> = task
        .get("checklist")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|c| c.get("text")?.as_str())
        .map(one_line)
        .collect();
    let title = one_line(text(task, "title"));
    let title = if title.is_empty() {
        "(untitled)"
    } else {
        &title
    };
    let mut lines = vec![
        format!("Task: {title}"),
        format!("List: {}", one_line(&list_name(view, &list))),
    ];
    let body = text(task, "body");
    if !body.trim().is_empty() {
        lines.push(format!("Description: {}", one_line(&cut(body, BODY_CHARS))));
    }
    if !checklist.is_empty() {
        lines.push(format!("Checklist: {}", checklist.join("; ")));
    }
    if !titles.is_empty() {
        lines.push(format!("Subtasks it has: {}", titles.join("; ")));
    }
    let language = if cx.language.language == "de" {
        "German"
    } else {
        "English"
    };
    let system = [
        "You help a person break a task down into steps in Ensydo, a task manager.".to_owned(),
        format!(
            "Suggest up to {MAX_STEPS} concrete next steps, in order, each a short task title that \
             starts with a verb."
        ),
        "Leave out steps the task already has as subtasks or checklist lines.".to_owned(),
        format!("Write them in the language of the task (the app is in {language})."),
        format!("Today is {}.", cx.today),
    ]
    .join("\n");
    Some(Asked {
        prompt: Prompt {
            system: system.into(),
            earlier: Vec::new(),
            user: lines.join("\n").into(),
        },
        lists: lists
            .into_iter()
            .map(|id| (id.to_owned(), list_name(view, id)))
            .collect(),
        has: titles.into_iter().chain(checklist).collect(),
    })
}

/// `s` without a list's mark at its start (`-`, `*`, `•`, `1.`, `1)`).
fn unmarked(s: &str) -> &str {
    let Some((mark, rest)) = s.split_once(' ') else {
        return s;
    };
    let number = mark
        .strip_suffix(['.', ')'])
        .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
    if number || matches!(mark, "-" | "*" | "•") {
        rest
    } else {
        s
    }
}

/// The steps in the model's answer (`readSteps`): one line each, none twice or that the task
/// `has`, at most [`MAX_STEPS`].
pub(super) fn read(answer: &Value, has: &[String]) -> Vec<Sensitive> {
    let mut seen: BTreeSet<String> = has.iter().map(|s| s.to_lowercase()).collect();
    answer
        .get("steps")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(|s| cut(unmarked(&one_line(s)), STEP_CHARS))
        .filter(|s| !s.is_empty() && seen.insert(s.to_lowercase()))
        .take(MAX_STEPS)
        .map(Sensitive::from)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn steps(answer: &Value, has: &[&str]) -> Vec<String> {
        let has: Vec<String> = has.iter().map(|s| (*s).to_owned()).collect();
        read(answer, &has)
            .iter()
            .map(|s| s.expose().to_owned())
            .collect()
    }

    #[test]
    fn steps_are_one_line_each_without_marks_repeats_or_ones_it_has() {
        let answer = json!({"steps": [
            "- Call\n the  venue", "2) Send invites", "CALL the venue", "Book a band", 7, " ", "10 chairs",
        ]});
        assert_eq!(
            steps(&answer, &["book a band"]),
            ["Call the venue", "Send invites", "10 chairs"]
        );
        assert_eq!(steps(&json!({"steps": "no"}), &[]), Vec::<String>::new());
    }

    #[test]
    fn at_most_eight_steps_of_two_hundred_characters() {
        let many: Vec<String> = (0..20).map(|n| format!("Step {n}")).collect();
        assert_eq!(steps(&json!({"steps": many}), &[]).len(), MAX_STEPS);
        let long = steps(&json!({"steps": ["é".repeat(300)]}), &[]);
        assert_eq!(long.first().map(|s| s.chars().count()), Some(STEP_CHARS));
    }
}
