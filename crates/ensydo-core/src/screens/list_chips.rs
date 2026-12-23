//! What a list's filter chips count of its tasks ([`super::list_filter`]): the kinds, who they're
//! assigned to and the tags, as counts, so a change to one task of a list of thousands changes the
//! counts by that task instead of counting the whole list again (zQK6zDIE: 18 ms of a change's 19
//! in a list of 20,000).

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::js::truthy;
use ensydo_kernel::tags::{parent_tag, tag_key};
use ensydo_kernel::tasks::Obj;
use serde_json::Value;

use super::Cx;

/// A tag, or one a task's tags are inside of, over the tasks counted.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct Tag {
    /// How it's spelled, with how many tasks spell it so, in the order found: it's offered as the
    /// first task with it spells it.
    spelled: Vec<(String, usize)>,
}

/// The counts. Open tasks count for all of them, completed ones (while they show) for who they're
/// assigned to.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(super) struct Chips {
    tasks: usize,
    notes: usize,
    /// By list, as who's in it decides whether they still are its tasks' ([`Cx::left`])
    assignees: BTreeMap<String, BTreeMap<String, usize>>,
    nobody: usize,
    /// By key ([`tag_key`])
    tags: BTreeMap<String, Tag>,
}

fn str_of<'a>(t: &'a Obj, key: &str) -> Option<&'a str> {
    t.get(key).and_then(Value::as_str)
}

fn tags_of(t: &Obj) -> impl Iterator<Item = &str> {
    t.get("tags")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
}

/// The tags `tag` counts for, `(key, spelling)`: itself and those it's inside of (`filterTags`).
fn covers(tag: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut at = Some(tag).filter(|t| !t.is_empty());
    while let Some(t) = at {
        out.push((tag_key(t), t.to_owned()));
        at = parent_tag(t);
    }
    out
}

/// One less, gone at none: whether there was one.
fn less(n: &mut usize) -> bool {
    n.checked_sub(1).map(|left| *n = left).is_some()
}

impl Chips {
    /// The counts over `tasks`, in the order the list shows them.
    pub(super) fn of<'a>(tasks: impl IntoIterator<Item = &'a Obj>) -> Self {
        let mut chips = Self::default();
        // (Each spelling worked out once: thousands of tasks share a few tags.)
        let mut known: BTreeMap<&str, Vec<(String, String)>> = BTreeMap::new();
        for t in tasks {
            chips.count_person(t);
            if !truthy(t.get("completedAt")) {
                chips.count_rest(t, &mut known);
            }
        }
        chips
    }

    /// The counts of a view of tasks from every list: `shown` counts for all of them (completed
    /// ones too, in a saved filter that picks those), `done`, the view's completed ones while
    /// they show, for who they're assigned to.
    pub(super) fn of_view<'a>(shown: &[&'a Obj], done: &[&'a Obj]) -> Self {
        let mut chips = Self::default();
        let mut known: BTreeMap<&str, Vec<(String, String)>> = BTreeMap::new();
        for t in shown {
            chips.count_person(t);
            chips.count_rest(t, &mut known);
        }
        for t in done {
            chips.count_person(t);
        }
        chips
    }

    /// Counts `t`'s kind and tags; `known`: what each spelling of a tag counts for.
    fn count_rest<'a>(&mut self, t: &'a Obj, known: &mut BTreeMap<&'a str, Vec<(String, String)>>) {
        self.count_kind(t);
        let mut seen: Vec<&str> = Vec::new();
        for tag in tags_of(t) {
            known.entry(tag).or_insert_with(|| covers(tag));
        }
        for tag in tags_of(t) {
            for (key, spelling) in known.get(tag).into_iter().flatten() {
                if !seen.contains(&key.as_str()) {
                    seen.push(key);
                    self.count_tag(key, spelling);
                }
            }
        }
    }

    fn count_person(&mut self, t: &Obj) {
        match str_of(t, "assignee").filter(|a| !a.is_empty()) {
            None => self.nobody += 1,
            Some(a) => {
                let list = str_of(t, "listId").unwrap_or_default();
                if !self.assignees.contains_key(list) {
                    self.assignees.insert(list.to_owned(), BTreeMap::new());
                }
                let Some(people) = self.assignees.get_mut(list) else {
                    return;
                };
                if let Some(n) = people.get_mut(a) {
                    *n += 1;
                } else {
                    people.insert(a.to_owned(), 1);
                }
            }
        }
    }

    fn count_kind(&mut self, t: &Obj) {
        match str_of(t, "kind").unwrap_or("task") {
            "task" => self.tasks += 1,
            "note" => self.notes += 1,
            _ => {}
        }
    }

    fn count_tag(&mut self, key: &str, spelling: &str) {
        if !self.tags.contains_key(key) {
            self.tags.insert(key.to_owned(), Tag::default());
        }
        let Some(tag) = self.tags.get_mut(key) else {
            return;
        };
        match tag.spelled.iter_mut().find(|(s, _)| s == spelling) {
            Some((_, n)) => *n += 1,
            None => tag.spelled.push((spelling.to_owned(), 1)),
        }
    }

    /// The tags one task counts for, each once.
    fn covered(t: &Obj) -> BTreeMap<String, String> {
        let mut out = BTreeMap::new();
        for (key, spelling) in tags_of(t).flat_map(covers) {
            out.entry(key).or_insert(spelling);
        }
        out
    }

    /// An open task of the list as it was (`was`) and as it is now (`None`: it isn't one).
    /// `false` when that can't be told from the counts: count them again ([`Chips::of`]). That's
    /// so for a tag of theirs spelled in more than one way, which is offered as its first task in
    /// the list spells it.
    pub(super) fn change(&mut self, was: Option<&Obj>, now: Option<&Obj>) -> bool {
        if was == now {
            return true;
        }
        was.is_none_or(|t| self.uncount(t))
            && now.is_none_or(|t| {
                self.count_person(t);
                self.count_kind(t);
                Self::covered(t).iter().all(|(key, spelling)| {
                    self.count_tag(key, spelling);
                    self.tags.get(key).is_some_and(|t| t.spelled.len() == 1)
                })
            })
    }

    /// A view's completed task as it was and as it is now, as [`Self::change`] for its open ones.
    pub(super) fn change_done(&mut self, was: Option<&Obj>, now: Option<&Obj>) -> bool {
        let known = was.is_none_or(|t| self.uncount_person(t));
        if let Some(t) = now {
            self.count_person(t);
        }
        known
    }

    fn uncount_person(&mut self, t: &Obj) -> bool {
        match str_of(t, "assignee").filter(|a| !a.is_empty()) {
            None => less(&mut self.nobody),
            Some(a) => {
                let list = str_of(t, "listId").unwrap_or_default();
                let Some(people) = self.assignees.get_mut(list) else {
                    return false;
                };
                let had = people.get_mut(a).is_some_and(less);
                if people.get(a) == Some(&0) {
                    people.remove(a);
                }
                if people.is_empty() {
                    self.assignees.remove(list);
                }
                had
            }
        }
    }

    fn uncount(&mut self, t: &Obj) -> bool {
        let person = self.uncount_person(t);
        let kind = match str_of(t, "kind").unwrap_or("task") {
            "task" => less(&mut self.tasks),
            "note" => less(&mut self.notes),
            _ => true,
        };
        person
            && kind
            && Self::covered(t).iter().all(|(key, spelling)| {
                let Some([(s, n)]) = self.tags.get_mut(key).map(|t| t.spelled.as_mut_slice())
                else {
                    return false;
                };
                if s != spelling || !less(n) {
                    return false;
                }
                if *n == 0 {
                    self.tags.remove(key);
                }
                true
            })
    }

    /// The open tasks of `kind` (`task`, `note`).
    pub(super) fn kind(&self, kind: &str) -> usize {
        match kind {
            "task" => self.tasks,
            "note" => self.notes,
            _ => 0,
        }
    }

    /// Who the tasks are assigned to, and whether one is assigned to nobody
    /// ([`Cx::assignee_of`]).
    pub(super) fn assignees(&self, cx: &Cx) -> (BTreeSet<&str>, bool) {
        let mut nobody = self.nobody > 0;
        let mut found = BTreeSet::new();
        for (list, people) in &self.assignees {
            for who in people.keys() {
                if cx.left(list, who) {
                    nobody = true;
                } else {
                    found.insert(who.as_str());
                }
            }
        }
        (found, nobody)
    }

    /// The tags, `(key, as offered, tasks)`.
    pub(super) fn tags(&self) -> impl Iterator<Item = (&str, &str, usize)> {
        self.tags.iter().filter_map(|(key, t)| {
            let (spelling, _) = t.spelled.first()?;
            let n = t.spelled.iter().map(|(_, n)| n).sum();
            Some((key.as_str(), spelling.as_str(), n))
        })
    }
}

#[cfg(test)]
mod tests {
    use ensydo_kernel::tags::filter_tags;
    use serde_json::json;

    use super::*;

    const TAGS: [&str; 7] = ["work", "Work", "work/a", "Work/B", "home", "", "caf\u{e9}"];
    const PEOPLE: [&str; 3] = ["", "ann", "bob"];
    const KINDS: [&str; 3] = ["task", "note", "other"];

    fn named(chips: &Chips) -> Vec<String> {
        let cx = super::super::cx::fallback_cx(0);
        chips
            .assignees(&cx)
            .0
            .into_iter()
            .map(str::to_owned)
            .collect()
    }

    /// A task from three small numbers; every spelling of "work" only with `mixed`.
    fn task(a: usize, b: usize, mixed: bool) -> Obj {
        let tag = |i: usize| match TAGS[i % 7] {
            "Work" | "Work/B" if !mixed => "home/x",
            t => t,
        };
        json!({ "kind": KINDS[a % 3], "assignee": PEOPLE[b % 3], "tags": [tag(a), tag(b)] })
            .as_object()
            .unwrap()
            .clone()
    }

    /// `filterTags` over the same tasks, by key.
    fn kernel(tasks: &[Obj]) -> BTreeMap<String, (String, f64)> {
        let tags: Vec<Vec<String>> = tasks
            .iter()
            .map(|t| tags_of(t).map(str::to_owned).collect())
            .collect();
        filter_tags(&tags, &|a, b| a.cmp(b))
            .into_iter()
            .map(|(t, n)| (tag_key(&t), (t, n)))
            .collect()
    }

    #[test]
    fn counted_as_the_kernel_counts_the_tags() {
        let tasks: Vec<Obj> = (0..60).map(|i| task(i, i * i + i / 7, true)).collect();
        #[expect(clippy::cast_precision_loss, reason = "a few tasks")]
        let ours: BTreeMap<String, (String, f64)> = Chips::of(&tasks)
            .tags()
            .map(|(k, s, n)| (k.to_owned(), (s.to_owned(), n as f64)))
            .collect();
        assert_eq!(ours, kernel(&tasks));
        assert!(ours.len() > 4, "{ours:?}");
    }

    #[test]
    fn a_change_counts_as_counting_again() {
        for mixed in [false, true] {
            let mut tasks: Vec<Obj> = (0..12).map(|i| task(i, i * 5, mixed)).collect();
            let mut chips = Chips::of(&tasks);
            let (mut told, mut again) = (0, 0);
            for step in 0..400_usize {
                let at = (step * 7) % 12;
                let new = task(step / 3, step / 5 + step % 4, mixed);
                let was = std::mem::replace(&mut tasks[at], new);
                if chips.change(Some(&was), Some(&tasks[at])) {
                    told += 1;
                } else {
                    again += 1;
                    chips = Chips::of(&tasks);
                }
                assert_eq!(chips, Chips::of(&tasks), "step {step}, mixed {mixed}");
            }
            // (Mixed, "work" is nearly always spelled in two ways among so few.)
            assert!(told > if mixed { 0 } else { 399 }, "{told}");
            assert_eq!(again > 0, mixed, "{again}");
        }
    }

    #[test]
    fn a_task_comes_and_goes() {
        let t = task(2, 1, false);
        let mut chips = Chips::default();
        assert!(chips.change(None, Some(&t)));
        assert_eq!(chips, Chips::of([&t]));
        assert!(chips.change(Some(&t), None));
        assert_eq!(chips, Chips::default());
        // One the counts don't have: count again.
        assert!(!chips.change(Some(&t), None));
    }

    #[test]
    fn a_views_completed_tasks_count_for_their_people_only() {
        let (a, b) = (task(0, 1, false), task(4, 2, false));
        let mut chips = Chips::of_view(&[&a], &[&b]);
        assert_eq!(named(&chips), ["ann", "bob"]);
        assert_eq!((chips.kind("task"), chips.kind("note")), (1, 0));
        assert!(chips.change_done(Some(&b), Some(&a)));
        assert_eq!(chips, Chips::of_view(&[&a], &[&a]));
        assert!(chips.change_done(Some(&a), None));
        assert_eq!(chips, Chips::of([&a]));
        // A saved filter of completed tasks: those are what it shows.
        let mut done = task(4, 1, false);
        done.insert("completedAt".into(), json!("2026-12-10T10:00:00.000Z"));
        assert_eq!(Chips::of_view(&[&done], &[]).tags().count(), 2);
    }

    #[test]
    fn a_completed_task_counts_for_its_person_only() {
        let mut t = task(0, 1, false);
        t.insert("completedAt".into(), json!("2026-12-10T10:00:00.000Z"));
        let chips = Chips::of([&t]);
        assert_eq!(named(&chips), ["ann"]);
        assert_eq!((chips.kind("task"), chips.tags().count()), (0, 0));
    }
}
