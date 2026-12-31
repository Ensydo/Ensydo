//! export.rs against what the web's `export.ts` writes for the same records
//! (`fixtures/export.fixture.json`, written by `apps/web/src/lib/rust-export-fixtures.test.ts`):
//! each list's JSON and CSV byte for byte, its file name, everything's JSON (`exportAll`) byte for
//! byte, and `fileSafe` and `repeatText` alone.
#![cfg(test)]

use ensydo_kernel::export::{
    BOM, export_all, export_name, export_one_list, file_safe, list_tasks, repeat_text, to_csv,
    to_json,
};
use ensydo_kernel::view::{ListOwners, Record, ViewData, ViewOptions, project};
use indexmap::IndexMap;
use serde_json::Value;

fn fixtures() -> Value {
    serde_json::from_str(include_str!("../fixtures/export.fixture.json")).unwrap()
}

/// The view of the fixture's records (and those of `more`), as the web's test projects them.
fn view_of(f: &Value, more: &[Value]) -> ViewData {
    let records = f["records"]
        .as_array()
        .unwrap()
        .iter()
        .chain(more)
        .map(|r| Record {
            id: r["id"].as_str().unwrap().to_owned(),
            space_id: r["spaceId"].as_str().unwrap().to_owned(),
            payload: r["payload"].as_object().cloned(),
        });
    let watched = IndexMap::new();
    project(
        records,
        &ViewOptions {
            inbox_name: f["inboxName"].as_str().unwrap(),
            me: None,
            watched: &watched,
            owners: &ListOwners::default(),
            german: false,
        },
    )
}

// @feature:lists.export
#[test]
fn one_list_exports_as_the_web_exports_it() {
    let f = fixtures();
    let now = f["now"].as_f64().unwrap();
    let view = view_of(&f, &[]);
    let lists = f["lists"].as_array().unwrap();
    assert_eq!(lists.len(), 6);
    for want in lists {
        let id = want["id"].as_str().unwrap();
        let list = &view.all_lists[id];
        let tasks = list_tasks(&view, list);
        let tasks: Vec<_> = tasks.iter().collect();
        let data = export_one_list(&list.fields, &tasks, now).unwrap();
        assert_eq!(to_json(&data), want["json"].as_str().unwrap(), "{id} json");
        assert!(!to_json(&data).contains("SECRETKEY"));
        let csv = to_csv(&list.fields, &tasks);
        assert_eq!(csv, want["csv"].as_str().unwrap(), "{id} csv");
        let name = list.fields["name"].as_str().unwrap_or("");
        assert_eq!(
            export_name(name, now).unwrap(),
            want["name"].as_str().unwrap(),
            "{id} name"
        );
    }
    assert_eq!(BOM.len_utf8(), 3);
}

// @feature:backup.export-json
#[test]
fn everything_exports_as_the_web_exports_it() {
    let f = fixtures();
    let now = f["now"].as_f64().unwrap();
    let view = view_of(&f, f["all"]["more"].as_array().unwrap());
    let json = to_json(&export_all(&view, now).unwrap());
    assert_eq!(json, f["all"]["json"].as_str().unwrap());
    assert!(!json.contains("SECRETKEY"));
    // The routine's list stays out; the one in the trash and the habits are in.
    assert!(!json.contains("Stretch"));
    assert!(json.contains("In a binned list"));
    assert!(json.contains("\"category\": \"Health\""));
    assert_eq!(
        export_name("ensydo", now).unwrap(),
        f["all"]["name"].as_str().unwrap()
    );
}

// @feature:lists.export
#[test]
fn file_names_and_repeats_read_as_the_webs() {
    let f = fixtures();
    for c in f["names"].as_array().unwrap() {
        let name = c["name"].as_str().unwrap();
        assert_eq!(file_safe(name), c["safe"].as_str().unwrap(), "{name:?}");
    }
    for c in f["repeats"].as_array().unwrap() {
        assert_eq!(
            repeat_text(Some(&c["repeat"])),
            c["text"].as_str().unwrap(),
            "{}",
            c["repeat"]
        );
    }
    assert_eq!(repeat_text(None), "");
}
