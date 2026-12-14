//! `links.ts`: how tasks, lists and saved filters show in links (the last 8 characters of their
//! Base62 ID), and the index that finds them by code, moved tasks by a former ID too.
//! Tests: `packages/core/src/links.test.ts`, `view.test.ts` (on the shim).

use std::collections::{BTreeMap, BTreeSet};

use crate::cold_path::cold_path;
use crate::ids::{from_short_id, short_id};
use crate::js::cmp_utf16;

/// `links.ts` `LINK_CODE_LENGTH`.
pub const LINK_CODE_LENGTH: usize = 8;

/// `links.ts` `linkCode`: the last 8 characters of the ID's Base62 form.
#[must_use]
pub fn link_code(id: &str) -> String {
    let s = short_id(id);
    let skip = s.chars().count().saturating_sub(LINK_CODE_LENGTH);
    s.chars().skip(skip).collect()
}

/// `links.ts` `CODE`: `/^[0-9A-Za-z]{8}$/`.
fn is_code(code: &str) -> bool {
    code.len() == LINK_CODE_LENGTH && code.bytes().all(|b| b.is_ascii_alphanumeric())
}

/// `links.ts` `LinkTask`: a task in the index.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LinkTask {
    /// Its ID.
    pub id: String,
    /// Its list.
    pub list_id: String,
    /// The IDs it had before it was moved.
    pub former_ids: Vec<String>,
}

/// Where the index reads its tasks, lists and saved filters when first asked (`LinkIndex`'s
/// constructor arguments, `setLists`, `setFilters`).
pub trait LinkSource {
    /// The tasks now.
    fn tasks(&self) -> Vec<LinkTask>;
    /// The lists' IDs now.
    fn lists(&self) -> Vec<String>;
    /// The saved filters' IDs now.
    fn filters(&self) -> Vec<String>;
}

/// Who an ID stands for: the task itself, or the tasks it was moved to.
#[derive(Debug, Clone)]
enum Claim {
    One(String),
    Many(BTreeSet<String>),
}

/// `links.ts` `LinkIndex`: finds tasks and lists by link code, kept up to date task by task
/// (`change_task`). Each kind is read from the [`LinkSource`] when first asked.
#[derive(Debug, Clone, Default)]
pub struct LinkIndex {
    tasks: BTreeMap<String, Vec<String>>,
    claims: BTreeMap<String, Claim>,
    list_of: BTreeMap<String, String>,
    lists: BTreeMap<String, Vec<String>>,
    list_ids: BTreeSet<String>,
    filters: BTreeMap<String, Vec<String>>,
    filter_ids: BTreeSet<String>,
    tasks_read: bool,
    lists_read: bool,
    filters_read: bool,
}

fn add(map: &mut BTreeMap<String, Vec<String>>, code: String, id: &str) {
    map.entry(code).or_default().push(id.to_owned());
}

fn code_in(map: &BTreeMap<String, Vec<String>>, id: &str) -> String {
    let c = link_code(id);
    match map.get(&c) {
        Some(ids) if ids.len() > 1 || ids.first().map(String::as_str) != Some(id) => short_id(id),
        _ => c,
    }
}

impl LinkIndex {
    /// `new LinkIndex(tasks, lists, filters)`: nothing read yet.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    fn build_tasks(&mut self, src: &dyn LinkSource) {
        if self.tasks_read {
            return;
        }
        self.tasks_read = true;
        cold_path("link codes", || {
            for t in src.tasks() {
                self.put(&t);
            }
        });
    }

    fn build_lists(&mut self, src: &dyn LinkSource) {
        if self.lists_read {
            return;
        }
        self.lists_read = true;
        for id in src.lists() {
            add(&mut self.lists, link_code(&id), &id);
            self.list_ids.insert(id);
        }
    }

    fn build_filters(&mut self, src: &dyn LinkSource) {
        if self.filters_read {
            return;
        }
        self.filters_read = true;
        for id in src.filters() {
            add(&mut self.filters, link_code(&id), &id);
            self.filter_ids.insert(id);
        }
    }

    /// `changeTask`: a task came (`before` none), went (`after` none), moved to another list or
    /// has other former IDs. Nothing to do while the tasks aren't read yet.
    pub fn change_task(&mut self, before: Option<&LinkTask>, after: Option<&LinkTask>) {
        if !self.tasks_read {
            return;
        }
        if let Some(b) = before {
            self.list_of.remove(&b.id);
            self.unclaim(&b.id, &b.id);
            for old in &b.former_ids {
                self.unclaim(old, &b.id);
            }
        }
        if let Some(a) = after {
            self.put(a);
        }
    }

    /// Whether the tasks were read: until then a change needn't be told (`change_task`).
    #[must_use]
    pub fn tasks_read(&self) -> bool {
        self.tasks_read
    }

    /// `setLists`: the lists changed; read again when next asked.
    pub fn set_lists(&mut self) {
        self.lists_read = false;
        self.lists.clear();
        self.list_ids.clear();
    }

    /// `setFilters`: the saved filters changed; read again when next asked.
    pub fn set_filters(&mut self) {
        self.filters_read = false;
        self.filters.clear();
        self.filter_ids.clear();
    }

    fn put(&mut self, t: &LinkTask) {
        self.list_of.insert(t.id.clone(), t.list_id.clone());
        self.claim(&t.id, &t.id);
        for old in &t.former_ids {
            self.claim(old, &t.id);
        }
    }

    fn claim(&mut self, id: &str, by: &str) {
        match self.claims.get_mut(id) {
            None => {
                self.claims.insert(id.to_owned(), Claim::One(by.to_owned()));
                add(&mut self.tasks, link_code(id), id);
            }
            Some(Claim::One(had)) => {
                if had != by {
                    let set = BTreeSet::from([had.clone(), by.to_owned()]);
                    self.claims.insert(id.to_owned(), Claim::Many(set));
                }
            }
            Some(Claim::Many(set)) => {
                set.insert(by.to_owned());
            }
        }
    }

    fn unclaim(&mut self, id: &str, by: &str) {
        match self.claims.get_mut(id) {
            None => {}
            Some(Claim::Many(set)) => {
                set.remove(by);
                if set.len() == 1
                    && let Some(only) = set.iter().next().cloned()
                {
                    self.claims.insert(id.to_owned(), Claim::One(only));
                }
            }
            Some(Claim::One(had)) => {
                if had != by {
                    return;
                }
                self.claims.remove(id);
                let c = link_code(id);
                if let Some(ids) = self.tasks.get_mut(&c) {
                    ids.retain(|x| x != id);
                    if ids.is_empty() {
                        self.tasks.remove(&c);
                    }
                }
            }
        }
    }

    /// `#resolve`: the task an ID stands for: a task of its own wins; of the copies it was moved
    /// to, the one with the smallest ID.
    fn resolve(&self, id: &str) -> Option<String> {
        match self.claims.get(id)? {
            Claim::One(by) => Some(by.clone()),
            Claim::Many(set) if set.contains(id) => Some(id.to_owned()),
            Claim::Many(set) => set.iter().min_by(|a, b| cmp_utf16(a, b)).cloned(),
        }
    }

    /// `taskCode`: the code in a task's link: 8 characters, or the full ID if another one shares them.
    pub fn task_code(&mut self, id: &str, src: &dyn LinkSource) -> String {
        self.build_tasks(src);
        code_in(&self.tasks, id)
    }

    /// `listCode`
    pub fn list_code(&mut self, id: &str, src: &dyn LinkSource) -> String {
        self.build_lists(src);
        code_in(&self.lists, id)
    }

    /// `filterCode`
    pub fn filter_code(&mut self, id: &str, src: &dyn LinkSource) -> String {
        self.build_filters(src);
        code_in(&self.filters, id)
    }

    /// `task`: the task a code stands for (an 8-character code or a full ID).
    pub fn task(&mut self, code: &str, src: &dyn LinkSource) -> Option<String> {
        self.build_tasks(src);
        if is_code(code) {
            let ids = self.tasks.get(code)?;
            // (A task's own ID before a former one, should they share the code.)
            let own = ids
                .iter()
                .find(|id| self.resolve(id).as_deref() == Some(id.as_str()));
            return self.resolve(own.or_else(|| ids.first())?);
        }
        self.resolve(&from_short_id(code)?)
    }

    /// `list`: the list a code stands for.
    pub fn list(&mut self, code: &str, src: &dyn LinkSource) -> Option<String> {
        self.build_lists(src);
        if is_code(code) {
            return self.lists.get(code)?.first().cloned();
        }
        from_short_id(code).filter(|id| self.list_ids.contains(id))
    }

    /// `filter`: the saved filter a code stands for.
    pub fn filter(&mut self, code: &str, src: &dyn LinkSource) -> Option<String> {
        self.build_filters(src);
        if is_code(code) {
            return self.filters.get(code)?.first().cloned();
        }
        from_short_id(code).filter(|id| self.filter_ids.contains(id))
    }

    /// `listOf`: the list a task is in, if it's known.
    pub fn list_of(&mut self, task: &str, src: &dyn LinkSource) -> Option<String> {
        self.build_tasks(src);
        self.list_of.get(task).cloned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Src(Vec<LinkTask>, Vec<String>);
    impl LinkSource for Src {
        fn tasks(&self) -> Vec<LinkTask> {
            self.0.clone()
        }
        fn lists(&self) -> Vec<String> {
            self.1.clone()
        }
        fn filters(&self) -> Vec<String> {
            Vec::new()
        }
    }

    #[test]
    fn finds_moved_tasks_and_shared_codes() {
        let x = "00000000-0000-4000-8000-000000000001".to_owned();
        let y = "00000000-0000-4000-8000-00d2a2b3cc06".to_owned();
        let t = |id: &str, former: &[&str]| LinkTask {
            id: id.into(),
            list_id: "l".into(),
            former_ids: former.iter().map(|s| (*s).to_owned()).collect(),
        };
        let src = Src(vec![t("a", &[&x]), t(&y, &[])], vec![]);
        let mut index = LinkIndex::new();
        assert_eq!(index.task(&link_code(&x), &src), Some("a".to_owned()));
        assert_eq!(index.list_of(&y, &src), Some("l".to_owned()));
        index.change_task(Some(&src.0[0]), None);
        assert_eq!(index.task(&link_code(&x), &src), None);
    }
}
