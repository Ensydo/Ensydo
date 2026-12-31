//! What a case may end with because it was decided so, or is a limit the docs name.

use super::search::{Case, IN_ONE_LIST, Order, Wrong};

/// A documented behaviour: where it's written, and the cases and results it covers.
pub struct Known {
    pub docs: &'static str,
    covers: fn(&Case, &Wrong) -> bool,
}

/// Whether one device did one of `a` and the other one of `b`.
fn met(c: &Case, a: &[&str], b: &[&str]) -> bool {
    let did = |script: &[&str], of: &[&str]| {
        let mut steps = script.iter().map(|s| s.trim_start_matches('?'));
        steps.any(|s| of.contains(&s))
    };
    (did(&c.a, a) && did(&c.b, b)) || (did(&c.a, b) && did(&c.b, a))
}

fn is(w: &Wrong, what: &str, start: &str, end: &str) -> bool {
    w.what == what && w.how.starts_with(start) && w.how.ends_with(end)
}

const MOVES: &[&str] = &["move", "move-inbox", "move-under", "sub-move"];

/// How often a device put a task somewhere else, as a new copy.
fn moves(script: &[&str], start: &str) -> usize {
    let (mut n, mut last) = (0, false);
    let done = |s: &&&str| !s.starts_with('?') && **s != "sync";
    for step in script.iter().filter(done) {
        last = MOVES.contains(step)
            || (*step == "restore" && start == "list-trash")
            || (*step == "undo" && last);
        n += usize::from(last);
    }
    n
}

/// Whether a device duplicated the task or its list or did one that repeats, so that there are two
/// on purpose, and they didn't both move it.
fn copied(c: &Case) -> bool {
    let mut all = c.a.iter().chain(&c.b);
    let both = moves(&c.a, c.start) > 0 && moves(&c.b, c.start) > 0;
    let two = ["duplicate", "l-duplicate"];
    let done = ["complete", "wontdo"];
    all.any(|s| two.contains(s) || (c.start == "repeat" && done.contains(s))) && !both
}

/// Only what the docs say, as narrow as it can be told from the actions.
pub const KNOWN: &[Known] = &[
    Known {
        // "Turning a task into a note (and back) only flips `kind`": its lines stay, hidden.
        docs: "docs/decisions/notes.md",
        covers: |c, w| {
            c.a.iter().chain(&c.b).any(|s| *s == "note")
                && is(w, "lost", "", "a line of a note's checklist")
        },
    },
    Known {
        // "Edits to the same lines on two devices keep both versions."
        docs: "docs/decisions/notes.md",
        covers: |c, w| met(c, &["body~"], &["body~"]) && is(w, "twice", "nbb: ", "notes"),
    },
    Known {
        // The same, and a second task on purpose, which has the line as well.
        docs: "docs/decisions/notes.md",
        covers: |c, w| {
            met(c, &["body~"], &["body~"]) && copied(c) && is(w, "twice", "nbb: ", IN_ONE_LIST)
        },
    },
    Known {
        // Deleting is an edit of `deletedAt` like any other, beside the text's.
        docs: "docs/architecture/records.md",
        covers: |c, w| {
            (met(c, &["comment~"], &["comment-"])
                && is(w, "lost", "typed by comment~", "a deleted comment"))
                || (met(c, &["line~"], &["line-"])
                    && is(w, "lost", "typed by line~", "a deleted line"))
                || (met(c, &["s-name"], &["s-delete"])
                    && is(w, "lost", "typed by s-name", "a deleted section"))
        },
    },
    Known {
        // The last write wins in every field but a task's notes and a list's description.
        docs: "docs/architecture/records.md",
        covers: |c, w| {
            met(c, &["r-desc"], &["r-desc"]) && is(w, "lost", "typed by r-desc", "nowhere")
        },
    },
    Known {
        // "When in doubt, both stay: a copy with files."
        docs: "docs/decisions/two-copies-of-a-task-moved-to-one-list-at-once-become-one.md",
        covers: |c, w| c.start == "file" && w.what == "twice" && met(c, MOVES, MOVES),
    },
    Known {
        // "Copies in different lists stay", and "two of which one is in the trash".
        docs: "docs/decisions/two-copies-of-a-task-moved-to-one-list-at-once-become-one.md",
        covers: |c, w| {
            let both = moves(&c.a, c.start) > 0 && moves(&c.b, c.start) > 0;
            // Of a repeating task the done one and the next are in one list, as they should be.
            let ticked = c.a.iter().chain(&c.b).any(|s| *s == "complete");
            let third = c.start == "repeat" && ticked && w.how.matches('+').count() == 2;
            let apart = w.how.contains('+') && !w.how.ends_with(IN_ONE_LIST);
            both && w.what == "twice" && (apart || third)
        },
    },
    Known {
        // Only copies "which name the same task as the last they were moved from" become one:
        // not those of two devices that each moved it twice.
        docs: "docs/decisions/two-copies-of-a-task-moved-to-one-list-at-once-become-one.md",
        covers: |c, w| {
            let both = moves(&c.a, c.start) > 1 && moves(&c.b, c.start) > 1;
            both && w.what == "twice" && w.how.ends_with(IN_ONE_LIST)
        },
    },
    Known {
        // "Purging wins over concurrent edits", of a list too: what was synced before the purge
        // came. What wasn't goes into the drafts.
        docs: "docs/decisions/purging-moving-trash-inbox-share-target.md",
        covers: |c, w| {
            let last = if c.order == Order::Second { &c.a } else { &c.b };
            let task = |s: &&str| s.contains("purge") && *s != "l-purge";
            let other = w.how.starts_with("typed by s-") || w.how.starts_with("typed by l-");
            (last.contains(&"l-purge") || (last.iter().any(task) && !other))
                && is(w, "lost", "typed by ", "nowhere")
                && !w.how.starts_with("typed by later ")
        },
    },
    Known {
        // A comment the server had already is a draft "only when the task wasn't in the trash here"
        // (where a task made a routine goes too).
        docs: "docs/architecture/records.md",
        covers: |c, w| {
            let trashed = |s: &[&str]| {
                let trash = s.iter().position(|s| ["trash", "routine"].contains(s));
                let after = |at: usize| s[at..].iter().skip_while(|s| **s != "sync");
                trash.is_some_and(|at| after(at).any(|s| *s == "purge"))
            };
            (trashed(&c.a) || trashed(&c.b))
                && is(w, "lost", "typed by comment+", "a comment on no task")
        },
    },
    Known {
        // "A subtask that was in the trash may be in the Inbox's trash twice."
        docs: "docs/decisions/2026-12-29-a-task-restored-from-a-deleted-list-goes-to-the-inbox.md",
        covers: |c, w| {
            c.start == "list-trash"
                && met(c, &["restore"], &["restore"])
                && is(w, "twice", "U0b", "")
        },
    },
];

/// Where it's written that this case ends like this.
pub fn known(case: &Case, wrong: &Wrong) -> Option<&'static str> {
    let k = KNOWN.iter().find(|k| (k.covers)(case, wrong))?;
    Some(k.docs)
}
