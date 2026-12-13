//! `task-tree.ts`: which task a subtask shows under, one rule for the view and the repo's walks
//! down the tree. `parent` is last-write-wins, so two devices can make two tasks each other's
//! parent; the rule cuts such a loop, so no task is ever its own ancestor.
//! Tests: `packages/core/src/task-tree.test.ts` (on the shim).

use indexmap::IndexMap;

use crate::js::cmp_utf16;

/// `task-tree.ts` `TreeTask`: what the rule reads of a task.
pub trait TreeTask {
    /// Its ID.
    fn id(&self) -> &str;
    /// The list it's in.
    fn list_id(&self) -> &str;
    /// The parent its record names, if any.
    fn parent(&self) -> Option<&str>;
    /// Whether it's in the trash (`deletedAt` set).
    fn deleted(&self) -> bool;
}

/// `task-tree.ts` `validParent`: the parent `t`'s record names, if that's a task of the same list
/// that isn't in the trash.
pub fn valid_parent<'a, T: TreeTask + 'a>(
    t: &T,
    tasks: &impl Fn(&str) -> Option<&'a T>,
) -> Option<String> {
    let parent = t.parent().filter(|p| !p.is_empty() && *p != t.id())?;
    let p = tasks(parent)?;
    (p.list_id() == t.list_id() && !p.deleted()).then(|| p.id().to_owned())
}

/// `task-tree.ts` `shownParent`: the parent `t` shows under: its record's, if valid, unless the
/// parents loop back to it; then the task with the smallest ID in the loop is top-level.
pub fn shown_parent<'a, T: TreeTask + 'a>(
    t: &T,
    tasks: &impl Fn(&str) -> Option<&'a T>,
) -> Option<String> {
    let parent = valid_parent(t, tasks)?;
    let mut lp: Vec<String> = vec![t.id().to_owned()];
    let mut p = Some(parent.clone());
    while let Some(at) = p {
        if at == t.id() {
            let smallest = lp
                .iter()
                .min_by(|a, b| cmp_utf16(a, b))
                .map_or("", String::as_str);
            return if smallest == t.id() {
                None
            } else {
                Some(parent)
            };
        }
        if lp.contains(&at) {
            // A loop further up, not through this task.
            return Some(parent);
        }
        let next = tasks(&at);
        lp.push(at);
        p = next.and_then(|n| valid_parent(n, tasks));
    }
    Some(parent)
}

/// `task-tree.ts` `subtasksOf`: each task's subtasks by [`shown_parent`], in the order of `tasks`;
/// not those in the trash. Parents in the order first met.
#[must_use]
pub fn subtasks_of<T: TreeTask>(tasks: &IndexMap<String, T>) -> IndexMap<String, Vec<&T>> {
    let lookup = |id: &str| tasks.get(id);
    let mut kids: IndexMap<String, Vec<&T>> = IndexMap::new();
    for t in tasks.values() {
        if t.deleted() {
            continue;
        }
        let Some(parent) = shown_parent(t, &lookup) else {
            continue;
        };
        kids.entry(parent).or_default().push(t);
    }
    kids
}

#[cfg(test)]
mod tests {
    use super::*;

    struct T {
        id: String,
        list: String,
        parent: Option<String>,
        deleted: bool,
    }
    impl TreeTask for T {
        fn id(&self) -> &str {
            &self.id
        }
        fn list_id(&self) -> &str {
            &self.list
        }
        fn parent(&self) -> Option<&str> {
            self.parent.as_deref()
        }
        fn deleted(&self) -> bool {
            self.deleted
        }
    }

    fn tasks(parents: &[(&str, Option<&str>)]) -> IndexMap<String, T> {
        parents
            .iter()
            .map(|(id, p)| {
                (
                    (*id).to_owned(),
                    T {
                        id: (*id).to_owned(),
                        list: "L".into(),
                        parent: p.map(str::to_owned),
                        deleted: false,
                    },
                )
            })
            .collect()
    }

    fn shown(ts: &IndexMap<String, T>) -> Vec<Option<String>> {
        let lookup = |id: &str| ts.get(id);
        ts.values().map(|t| shown_parent(t, &lookup)).collect()
    }

    #[test]
    fn cuts_a_loop_at_its_smallest_id() {
        let ts = tasks(&[("y", Some("x")), ("x", Some("y"))]);
        assert_eq!(shown(&ts), vec![Some("x".to_owned()), None]);
        let ts = tasks(&[("x", Some("y")), ("y", Some("x")), ("d", Some("x"))]);
        assert_eq!(
            shown(&ts),
            vec![None, Some("x".to_owned()), Some("x".to_owned())]
        );
        let kids = subtasks_of(&ts);
        let x: Vec<&str> = kids.get("x").unwrap().iter().map(|t| t.id()).collect();
        assert_eq!(x, vec!["y", "d"]);
    }
}
