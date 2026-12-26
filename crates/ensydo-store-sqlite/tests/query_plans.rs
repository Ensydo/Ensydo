//! Every statement of the store finds its rows by an index (zQK6zDIE): each SQL string in
//! `src/lib.rs` that reads, changes or deletes rows of `records` or `record_tags` is planned
//! (`EXPLAIN QUERY PLAN`) on a store's file, and a plan that reads the whole table fails, so a
//! new query without an index fails here rather than in a large account. The few that read every
//! row on purpose are in [`WHOLE`].
#![expect(
    clippy::unwrap_used,
    clippy::disallowed_methods,
    reason = "a test reads its crate's source and a file of its own; a panic fails it"
)]

use ensydo_kernel::local_crypto::LocalKey;
use ensydo_store_sqlite::SqliteStore;
use zeroize::Zeroizing;

/// The statements that read every row by design: `all` (the `SELECT` alone), `versions`
/// (after a sync: the numbers alone, nothing decrypted), a snapshot's count, and `clear`.
const WHOLE: [&str; 4] = [
    "select id, space_id, key_id, seq, rev, dirty, d, p, c, pa, l, h, n, ct\n  from records",
    "select id, rev, seq from records",
    "select count(*) from records",
    "delete from records; delete from meta; delete from calendars; delete from moved_rows;",
];

/// The string literals of `source` (Rust's `"…"`, with `\"` and `\\` escapes).
fn literals(source: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut chars = source.chars();
    while let Some(c) = chars.next() {
        // Skip comments, which may quote SQL.
        if c == '/' {
            let rest = chars.as_str();
            if rest.starts_with('/') {
                let end = rest.find('\n').unwrap_or(rest.len());
                chars = rest.get(end..).unwrap_or_default().chars();
            }
            continue;
        }
        if c == '\'' {
            // A char literal ('"') or a lifetime: skip a quoted char.
            let rest = chars.as_str();
            if rest.starts_with("\"'") || rest.starts_with("\\\"'") {
                let end = rest.find('\'').unwrap() + 1;
                chars = rest.get(end..).unwrap_or_default().chars();
            }
            continue;
        }
        if c != '"' {
            continue;
        }
        let mut s = String::new();
        while let Some(c) = chars.next() {
            match c {
                '\\' => {
                    if let Some(e) = chars.next() {
                        s.push(match e {
                            'n' => '\n',
                            '0' => '\0',
                            other => other,
                        });
                    }
                }
                '"' => break,
                c => s.push(c),
            }
        }
        out.push(s);
    }
    out
}

/// The statements of `src/lib.rs` on `records` and `record_tags`, `{SELECT}` spelled out.
fn statements() -> Vec<String> {
    let source = include_str!("../src/lib.rs");
    let all = literals(source);
    let select = all
        .iter()
        .find(|s| s.starts_with("select id, space_id"))
        .unwrap()
        .clone();
    all.into_iter()
        .map(|s| s.replace("{SELECT}", &select))
        .filter(|s| {
            let s = s.trim_start();
            let verb = ["select", "delete", "update", "insert"]
                .iter()
                .any(|v| s.starts_with(v));
            verb && (s.contains(" records") || s.contains("record_tags"))
        })
        .collect()
}

#[test]
fn every_statement_finds_its_rows_by_an_index() {
    let dir = std::env::temp_dir().join(format!("ensydo-query-plans-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("store.db");
    let path = path.to_str().unwrap();
    let key = LocalKey::from_stored("BQwTGiEoLzY9REtSWWBnbnV8g4qRmJ+mrbS7wsnQ194=").unwrap();
    drop(SqliteStore::open(path, key, &Zeroizing::new([1; 32])).unwrap());
    let db = rusqlite::Connection::open(path).unwrap();

    let statements = statements();
    // The hot reads are among them (the parser found the store's SQL).
    for hot in [
        "where id = space_id",
        "where pa = ?",
        "where d = 1",
        "where space_id = ?",
        "select id from record_tags where tag = ?",
    ] {
        assert!(
            statements.iter().any(|s| s.contains(hot)),
            "no statement has {hot:?}"
        );
    }
    let mut whole = Vec::new();
    for sql in &statements {
        if WHOLE.contains(&sql.as_str()) {
            continue;
        }
        // `?` as a value: a plan doesn't depend on it.
        let plan_sql = format!("explain query plan {}", sql.replace('?', "'x'"));
        let mut stmt = db.prepare(&plan_sql).unwrap();
        let plan: Vec<String> = stmt
            .query_map([], |row| row.get::<_, String>(3))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        // `SCAN records` alone reads every row; `SCAN … USING INDEX` reads a partial index.
        if plan
            .iter()
            .any(|step| step.starts_with("SCAN") && !step.contains("USING"))
        {
            whole.push(format!("{sql}\n  → {}", plan.join(" / ")));
        }
    }
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(
        whole.is_empty(),
        "these read every row; give them an index (or add them to WHOLE with why):\n{}",
        whole.join("\n")
    );
}
