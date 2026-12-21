//! Migrations expand, then contract (docs/decisions/migrations-expand-then-contract.md, DR-5):
//! a release only adds, so the release before it keeps working against the new schema while a
//! deploy runs and after a rollback; a statement that removes or changes what the previous
//! release may use comes in a later release than the code that stopped using it.
//!
//! This flags such a statement in a new migration (no database needed: it reads the files): a
//! table or column dropped, a table or column renamed, a column's type changed or made
//! `not null`, rows deleted or a table truncated. Each migration that has one is listed in
//! [`CONTRACTS`] with why it's safe: which release stopped using what it removes (or why nothing
//! did). Adding a line there is the review: the reviewer checks the claim against the previous
//! release's code. What it loses is checked by ts-tests/migration-data.test.ts, against a database.
#![expect(
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "a test; a panic fails it"
)]

use std::collections::BTreeMap;
use std::path::Path;

/// The migrations that contract, by number, with why the release before them didn't need what
/// they remove. New ones need a line, and the review checks it.
const CONTRACTS: &[(u32, &str)] = &[
    // Before the first release with users (v0): the format resets of that time.
    (
        2,
        "v0: the records' format reset, before any user (docs/decisions.md)",
    ),
    (3, "v0: the records' format reset, before any user"),
    (
        32,
        "the reminders' ids, unused since 027's tokens; the migration refuses while any is set (jYtSILhM)",
    ),
    (
        35,
        "records.updated_at, unread since 035's seq; dropped for privacy, a decision",
    ),
    (
        36,
        "files.created_by, unread since the owner's quota; dropped for privacy, a decision",
    ),
    (
        37,
        "the identity reset (M51bVT2d): apps register their keys again, shares are sent again",
    ),
    (
        53,
        "the plain columns, unwritten and unread since 052 (the data key, XpGwjpXA)",
    ),
    (
        59,
        "shares sealed as v1 boxes, which apps since 059 can't open; their senders send again (oy3ABmLw)",
    ),
    (61, "v1 boxes, unread since 059 (oy3ABmLw)"),
];

/// The SQL of `text` as statements, lowercased, without comments or what strings say, with
/// whitespace folded; a dollar-quoted body stays in its statement.
fn statements(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut chars = text.chars().peekable();
    let mut dollar: Option<String> = None;
    let mut quoted = false;
    while let Some(c) = chars.next() {
        if let Some(tag) = &dollar {
            cur.push(c);
            if c == '$' && cur.ends_with(tag.as_str()) {
                dollar = None;
            }
            continue;
        }
        if quoted {
            // What a string says isn't SQL: only its end is kept.
            if c == '\'' {
                cur.push(c);
                quoted = false;
            }
            continue;
        }
        match c {
            '-' if chars.peek() == Some(&'-') => {
                for c in chars.by_ref() {
                    if c == '\n' {
                        break;
                    }
                }
                cur.push(' ');
            }
            '\'' => {
                quoted = true;
                cur.push(c);
            }
            '$' => {
                let mut tag = String::from('$');
                while let Some(&n) = chars.peek() {
                    chars.next();
                    tag.push(n);
                    if n == '$' {
                        break;
                    }
                }
                cur.push_str(&tag);
                dollar = Some(tag);
            }
            ';' => out.push(std::mem::take(&mut cur)),
            c => cur.push(c),
        }
    }
    out.push(cur);
    out.into_iter()
        .map(|s| {
            s.split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .to_lowercase()
        })
        .filter(|s| !s.is_empty())
        .collect()
}

/// What in `statement` contracts the schema, if anything. A function's body (a trigger's) runs
/// later, on rows the app writes, so it isn't the migration's own doing.
fn contracts(statement: &str) -> Option<&'static str> {
    let s = format!(" {statement} ");
    if s.starts_with(" create function") || s.starts_with(" create or replace function") {
        return None;
    }
    // `alter column <name> type …` or `… set data type …`; not `create type` or a column named so.
    let retyped = s.split(" alter column ").skip(1).any(|rest| {
        let mut words = rest.split(' ').skip(1);
        matches!(words.next(), Some("type"))
            || rest.split(' ').nth(1) == Some("set") && rest.contains(" data type ")
    });
    [
        (s.contains(" drop table "), "drops a table"),
        (s.contains(" drop column "), "drops a column"),
        (s.contains(" rename "), "renames"),
        (retyped, "changes a column's type"),
        (s.contains(" set not null"), "makes a column not null"),
        (s.contains(" delete from "), "deletes rows"),
        (s.contains(" truncate "), "truncates a table"),
    ]
    .into_iter()
    .find_map(|(hit, what)| hit.then_some(what))
}

#[expect(
    clippy::disallowed_methods,
    reason = "the test reads the migration files"
)]
fn migrations() -> BTreeMap<u32, (String, String)> {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
    std::fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|x| x == "sql"))
        .map(|p| {
            let name = p.file_name().unwrap().to_str().unwrap().to_owned();
            let n: u32 = name
                .split('_')
                .next()
                .unwrap()
                .parse()
                .expect("NNN_name.sql");
            (n, (name, std::fs::read_to_string(&p).unwrap()))
        })
        .collect()
}

#[test]
fn every_migration_that_contracts_says_why_the_release_before_it_is_safe() {
    let listed: BTreeMap<u32, &str> = CONTRACTS.iter().copied().collect();
    let mut unlisted = Vec::new();
    let mut found = Vec::new();
    for (n, (name, text)) in migrations() {
        let hits: Vec<String> = statements(&text)
            .iter()
            .filter_map(|s| {
                contracts(s)
                    .map(|what| format!("{what}: {}", s.chars().take(90).collect::<String>()))
            })
            .collect();
        if hits.is_empty() {
            continue;
        }
        found.push(n);
        if !listed.contains_key(&n) {
            unlisted.push(format!("{name}\n    {}", hits.join("\n    ")));
        }
    }
    assert!(
        unlisted.is_empty(),
        "a migration removes or changes what the release before it may use:\n  {}\n\
         Expand first, contract a release later (docs/decisions/migrations-expand-then-contract.md): \
         if the previous release no longer uses it, add the migration to CONTRACTS in this file \
         with which release stopped using it, for the review to check.",
        unlisted.join("\n  ")
    );
    let stale: Vec<u32> = listed
        .keys()
        .copied()
        .filter(|n| !found.contains(n))
        .collect();
    assert!(
        stale.is_empty(),
        "CONTRACTS lists migrations that don't contract: {stale:?}"
    );
}

#[test]
fn reads_what_contracts_and_not_what_adds() {
    let hits = |sql: &str| -> Vec<&'static str> {
        statements(sql)
            .iter()
            .filter_map(|s| contracts(s))
            .collect()
    };
    assert_eq!(
        hits("alter table users add column x text;"),
        Vec::<&str>::new()
    );
    assert_eq!(
        hits("create index concurrently i on t (x);"),
        Vec::<&str>::new()
    );
    assert_eq!(hits("create type kind as enum ('a');"), Vec::<&str>::new());
    assert_eq!(hits("alter table t drop column x;"), ["drops a column"]);
    assert_eq!(hits("ALTER TABLE t\n  DROP COLUMN x;"), ["drops a column"]);
    assert_eq!(hits("drop table t;"), ["drops a table"]);
    assert_eq!(hits("alter table t rename column a to b;"), ["renames"]);
    assert_eq!(hits("alter table t rename to u;"), ["renames"]);
    assert_eq!(
        hits("alter table t alter column a type bigint;"),
        ["changes a column's type"]
    );
    assert_eq!(
        hits("alter table t alter column a set not null;"),
        ["makes a column not null"]
    );
    assert_eq!(hits("delete from t where x;"), ["deletes rows"]);
    assert_eq!(hits("truncate t;"), ["truncates a table"]);
    // Comments and a trigger's body aren't the migration's doing; a DO block is.
    assert_eq!(hits("-- drop table t;\nselect 1;"), Vec::<&str>::new());
    assert_eq!(
        hits(
            "create function f() returns trigger language plpgsql as $$ begin delete from t; return null; end $$;"
        ),
        Vec::<&str>::new()
    );
    assert_eq!(
        hits("do $$ begin alter table t drop column x; end $$;"),
        ["drops a column"]
    );
    // A string that merely says it.
    assert_eq!(
        hits("comment on table t is 'we never drop table t';"),
        Vec::<&str>::new()
    );
}
