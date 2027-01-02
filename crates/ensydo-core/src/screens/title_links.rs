//! Links in task titles as the shell draws them (AhwwSInz; the web's `TitleText.svelte`): each
//! row says where its title's links are ([`super::row::TaskRow::title_links`]); the JSON the
//! shell reads says which of them are to the server's tasks (`task`, `bare`) and what those
//! tasks are (`linkedTasks`, a chip's title and whether it's done), for the rows it holds (a long
//! screen's window) alone. A screen keeps the tasks its chips name ([`Linked`]): a change to one
//! of them tells the screen again, though its rows didn't change. The tasks the page's own
//! description links to (a list's, a saved filter's) are among them, for its chips.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::links::{LinkIndex, LinkTask, link_code};
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use serde_json::Value;

use crate::markdown::{Origins, classify, is_app, parse, rows_for};

/// The tasks a screen's titles link to, as the shell last read it.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(super) struct Linked {
    /// The tasks found.
    ids: BTreeSet<String>,
    /// Every code, found or not (a task that comes later).
    codes: BTreeSet<String>,
}

impl Linked {
    /// Whether one of `tasks` (as they were or are) is one the chips name, or may now be.
    pub(super) fn touched_by(&self, tasks: &[Obj]) -> bool {
        tasks.iter().any(|t| {
            t.get("id").and_then(Value::as_str).is_some_and(|id| {
                self.ids.contains(id)
                    || self.codes.contains(&link_code(id))
                    || link_task(id, t)
                        .former_ids
                        .iter()
                        .any(|f| self.codes.contains(&link_code(f)))
            })
        })
    }
}

/// A task as the link index reads it (the kernel's `view::link_task`, which the view keeps to
/// itself): its id, list and former ids.
fn link_task(id: &str, t: &Obj) -> LinkTask {
    LinkTask {
        id: id.to_owned(),
        list_id: t
            .get("listId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        former_ids: t
            .get("formerIds")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|v| v.as_str().map(str::to_owned))
            .collect(),
    }
}

/// Keeps `index` up to the view: with `before` (the tasks a read touched, as they were), task by
/// task; else read again when next asked.
pub(super) fn follow(
    index: &mut LinkIndex,
    before: Option<&BTreeMap<String, Option<Obj>>>,
    view: &ViewData,
) {
    let Some(before) = before else {
        *index = LinkIndex::new();
        return;
    };
    if !index.tasks_read() {
        return;
    }
    for (id, was) in before {
        let was = was.as_ref().map(|t| link_task(id, t));
        let now = view.tasks.get(id).map(|t| link_task(id, t));
        index.change_task(was.as_ref(), now.as_ref());
    }
}

/// Each `titleLinks` in `v`, as it's read.
fn each_links(v: &mut Value, f: &mut impl FnMut(&mut Vec<Value>)) {
    match v {
        Value::Object(o) => {
            for (k, v) in o.iter_mut() {
                match v {
                    Value::Array(links) if k == "titleLinks" => f(links),
                    _ => each_links(v, f),
                }
            }
        }
        Value::Array(a) => a.iter_mut().for_each(|v| each_links(v, f)),
        _ => {}
    }
}

/// A screen's JSON for the shell with its title links to the server's tasks marked (`task`, the
/// code, and `bare`, whether the chip shows the task's title; `app`: the app opens it itself, one
/// of the server's tasks or lists) and those tasks (`linkedTasks`),
/// and what its chips name; as it is, and nothing, when no title in it and not its description
/// links to one. Only a JSON with title links or a description that may have one is read again.
///
/// # Errors
/// When it can't be written (it always can: plain values).
pub(super) fn with_linked_tasks(
    json: String,
    server: Option<&str>,
    view: &ViewData,
    index: &mut LinkIndex,
) -> serde_json::Result<(String, Option<Linked>)> {
    if !json.contains("\"titleLinks\"")
        && !(json.contains("\"description\"") && json.contains("/t/"))
    {
        return Ok((json, None));
    }
    let origins = Origins::of(server.unwrap_or_default());
    let mut v: Value = serde_json::from_str(&json)?;
    let mut codes: Vec<String> = Vec::new();
    let mut app = false;
    each_links(&mut v, &mut |links| {
        for link in links.iter_mut().filter_map(Value::as_object_mut) {
            let text = link.get("text").and_then(Value::as_str).unwrap_or_default();
            let url = link.get("url").and_then(Value::as_str).unwrap_or_default();
            let (_, task, bare) = classify(url, text, &origins);
            if is_app(Some(url), &origins) {
                link.insert("app".into(), true.into());
                app = true;
            }
            let Some(code) = task else { continue };
            link.insert("bare".into(), bare.into());
            link.insert("task".into(), code.clone().into());
            if !codes.contains(&code) {
                codes.push(code);
            }
        }
    });
    for code in v
        .get("description")
        .and_then(Value::as_str)
        .filter(|d| d.contains("/t/"))
        .into_iter()
        .flat_map(|d| rows_for(&parse(d), &origins))
        .flat_map(|row| row.links)
        .filter_map(|link| link.task)
    {
        if !codes.contains(&code) {
            codes.push(code);
        }
    }
    if codes.is_empty() {
        let json = if app {
            serde_json::to_string(&v)?
        } else {
            json
        };
        return Ok((json, None));
    }
    let mut linked = Linked::default();
    let mut tasks = Vec::new();
    for code in codes {
        if let Some(t) = index
            .task(&code, view)
            .and_then(|id| super::task::linked_task(view, &code, &id))
        {
            linked.ids.insert(t.id.clone());
            tasks.push(t);
        }
        linked.codes.insert(code);
    }
    if let Value::Object(o) = &mut v {
        o.insert("linkedTasks".into(), serde_json::to_value(tasks)?);
    }
    Ok((serde_json::to_string(&v)?, Some(linked)))
}
