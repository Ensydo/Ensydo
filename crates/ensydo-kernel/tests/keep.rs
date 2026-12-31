//! Google Keep's notes as Google Takeout writes them (`keep.rs`, qBqE1nsP). Google documents no
//! format; these files are made up in the shape its exports have.
#![cfg(test)]
use std::collections::BTreeSet;

use ensydo_kernel::keep::{
    KeepEntry, KeepFile, KeepInput, KeepLine, KeepNote, KeepWords, Left, LeftWhy, MAX_NOTE_FILE,
    is_note_text, preview, read,
};
use serde_json::{Value, json};

const DIR: &str = "Takeout/Keep/";

fn file(name: &str, note: &Value) -> KeepFile {
    KeepFile {
        name: format!("{DIR}{name}.json"),
        text: note.to_string(),
    }
}

fn entry(name: &str, size: u64) -> KeepEntry {
    KeepEntry {
        name: name.to_owned(),
        size: Some(size),
    }
}

fn input(files: Vec<KeepFile>, entries: Vec<KeepEntry>) -> KeepInput {
    KeepInput {
        files,
        entries,
        words: KeepWords {
            list: "Google Keep".into(),
            archive: "Google Keep archive".into(),
            picture: "Picture".into(),
        },
        max_file_bytes: Some(25_000_000),
    }
}

/// A note with what every export has, and `more` over it.
fn note(more: &Value) -> Value {
    let mut n = json!({
        "color": "DEFAULT", "isTrashed": false, "isPinned": false, "isArchived": false,
        "title": "Shopping", "textContent": "Milk\nBread",
        "createdTimestampUsec": 1_600_000_000_123_456_u64,
        "userEditedTimestampUsec": 1_700_000_000_654_321_u64,
    });
    for (k, v) in more.as_object().unwrap() {
        n.as_object_mut().unwrap().insert(k.clone(), v.clone());
    }
    n
}

/// The one note of a file with it.
fn one(more: &Value) -> KeepNote {
    let read = read(&input(vec![file("a", &note(more))], vec![])).unwrap();
    assert_eq!(read.notes.len(), 1, "{:?}", read.left);
    read.notes.into_iter().next().unwrap()
}

/// Why the one note of a file stays out, or what of it does.
fn left(more: &Value) -> Vec<(LeftWhy, u32)> {
    whys(
        &read(&input(vec![file("a", &note(more))], vec![]))
            .unwrap()
            .left,
    )
}

fn whys(left: &[Left]) -> Vec<(LeftWhy, u32)> {
    left.iter().map(|l| (l.why, l.count)).collect()
}

#[test]
fn a_note_comes_in_whole() {
    let n = one(&json!({
        "isPinned": true, "isArchived": true,
        "labels": [{ "name": "Home" }, { "name": "#home" }, { "name": "To  buy" }, { "name": " " }],
        "annotations": [
            { "source": "WEBLINK", "title": "A [good] shop", "url": "https://shop.example/a (b)" },
            { "source": "WEBLINK", "title": "Bad", "url": "javascript:alert(1)" },
        ],
    }));
    assert_eq!(n.key, "keep:1600000000123456");
    assert_eq!(n.title, "Shopping");
    assert_eq!(
        n.body,
        "Milk\nBread\n\n[A \\[good\\] shop](https://shop.example/a%20%28b%29)"
    );
    assert_eq!(n.tags, ["Home", "To buy"]);
    assert_eq!(
        (n.created, n.edited),
        (1_600_000_000_123, 1_700_000_000_654)
    );
    assert!(n.pinned && n.archived && n.lines.is_empty());
}

#[test]
fn a_link_in_the_text_isnt_repeated() {
    let n = one(&json!({
        "textContent": "see https://a.example/x",
        "annotations": [{ "title": "X", "url": "https://a.example/x" }],
    }));
    assert_eq!(n.body, "see https://a.example/x");
}

#[test]
fn a_checklist_keeps_its_ticks() {
    let n = one(&json!({
        "title": "", "textContent": null,
        "listContent": [
            { "text": "Milk", "isChecked": true }, { "text": "Bread", "isChecked": false },
            { "text": "" }, { "text": "Eggs" }, { "text": "Tea" },
        ],
    }));
    assert_eq!(n.title, "Milk, Bread, Eggs");
    let lines: Vec<(&str, bool)> = n
        .lines
        .iter()
        .map(|KeepLine { text, done }| (text.as_str(), *done))
        .collect();
    assert_eq!(
        lines,
        [
            ("Milk", true),
            ("Bread", false),
            ("Eggs", false),
            ("Tea", false)
        ]
    );
}

#[test]
fn without_a_title_the_first_line_is_it() {
    let n = one(&json!({ "title": "", "textContent": "Call Ada\r\ntomorrow\u{0} at 9" }));
    assert_eq!(
        (n.title.as_str(), n.body.as_str()),
        ("Call Ada", "tomorrow at 9")
    );
    // One too long for a title is cut there, and stays whole in the text.
    let long = "word ".repeat(100);
    let n = one(&json!({ "title": "", "textContent": long }));
    assert!(n.title.len() <= 200);
    assert_eq!(n.body, long.trim());
    // So does a title that long.
    let n = one(&json!({ "title": long, "textContent": "x" }));
    assert_eq!(n.body, format!("{}\n\nx", long.trim()));
    // A bookmark alone is named by its page.
    let n = one(&json!({
        "title": "", "textContent": "",
        "annotations": [{ "title": "A page", "url": "https://a.example" }],
    }));
    assert_eq!(n.title, "A page");
}

#[test]
fn pictures_are_found_beside_the_note_or_in_another_zip() {
    let files = vec![file(
        "a",
        &note(&json!({
            "title": "", "textContent": "",
            "attachments": [
                { "filePath": "1.jpeg", "mimetype": "image/jpeg" },
                { "filePath": "2.png", "mimetype": "image/png" },
                { "filePath": "2.png", "mimetype": "image/png" },
                { "filePath": "3.3gp", "mimetype": "audio/3gpp" },
                { "filePath": "4.xyz", "mimetype": "text/html" },
                { "filePath": "big.png", "mimetype": "image/png" },
                { "filePath": "../../etc/passwd", "mimetype": "image/png" },
            ],
        })),
    )];
    let entries = vec![
        entry("Takeout/Keep/1.jpg", 10),
        entry("part-2/Takeout/Keep/2.png", 10),
        entry("Takeout/Keep/3.3gp", 10),
        entry("Takeout/Keep/4.xyz", 10),
        entry("Takeout/Keep/big.png", 25_000_001),
    ];
    let mut input = input(files, entries);
    let got = read(&input).unwrap();
    let n = got.notes.first().unwrap();
    assert_eq!(n.title, "Picture");
    let found: Vec<(&str, &str, &str)> = n
        .pictures
        .iter()
        .map(|p| (p.entry.as_str(), p.name.as_str(), p.kind.as_str()))
        .collect();
    assert_eq!(
        found,
        [
            ("Takeout/Keep/1.jpg", "1.jpg", "image/jpeg"),
            ("part-2/Takeout/Keep/2.png", "2.png", "image/png"),
            ("Takeout/Keep/3.3gp", "3.3gp", "audio/3gpp"),
            ("Takeout/Keep/4.xyz", "4.xyz", ""),
        ]
    );
    assert_eq!(
        whys(&got.left),
        [(LeftWhy::FileMissing, 1), (LeftWhy::FileTooBig, 1)]
    );
    let seen = preview(&input).unwrap();
    assert_eq!((seen.notes, seen.pictures, seen.files), (1, 2, 2));
    // Without a server that keeps files a note of only files has nothing to bring; one with text
    // comes in without them.
    input.max_file_bytes = None;
    let got = read(&input).unwrap();
    assert!(got.notes.is_empty());
    assert_eq!(whys(&got.left), [(LeftWhy::FilesOff, 6)]);
    input.files = vec![file(
        "a",
        &note(&json!({ "attachments": [{ "filePath": "2.png" }] })),
    )];
    let got = read(&input).unwrap();
    assert_eq!(got.notes.len(), 1);
    assert_eq!(whys(&got.left), [(LeftWhy::FilesOff, 1)]);
}

#[test]
fn what_stays_out_is_said() {
    assert_eq!(left(&json!({ "isTrashed": true })), [(LeftWhy::Trashed, 1)]);
    assert_eq!(
        left(&json!({ "title": " ", "textContent": "\n" })),
        [(LeftWhy::Empty, 1)]
    );
    assert_eq!(
        left(&json!({ "textContent": "\"".repeat(300_000) })),
        [(LeftWhy::TooLong, 1)]
    );
    assert_eq!(left(&json!({ "color": "RED" })), [(LeftWhy::Colours, 1)]);
    assert_eq!(
        left(&json!({ "textContentHtml": "<p><span style=\"font-weight: 700\">a</span></p>" })),
        [(LeftWhy::Formatting, 1)]
    );
    assert_eq!(
        left(&json!({ "textContentHtml": "<p style=\"font-weight:400;font-style:normal\">a</p>" })),
        []
    );
    assert_eq!(
        left(&json!({ "sharees": [
            { "isOwner": true, "email": "me@a.example" }, { "isOwner": false, "email": "b@a.example" },
        ] })),
        [(LeftWhy::People, 1)]
    );
    assert_eq!(
        left(&json!({ "tasks": [{ "id": "x" }] })),
        [(LeftWhy::Reminders, 1)]
    );
    let labels: Vec<Value> = (0..30)
        .map(|i| json!({ "name": format!("l{i}") }))
        .collect();
    assert_eq!(left(&json!({ "labels": labels })), [(LeftWhy::Labels, 1)]);
}

#[test]
fn hostile_files_do_no_harm() {
    // Every field of the wrong type: an empty note.
    let wrong = json!({
        "title": 5, "textContent": ["x"], "listContent": { "a": 1 }, "isTrashed": "yes",
        "labels": "x", "attachments": [1, null, { "filePath": 3 }], "annotations": [[]],
        "createdTimestampUsec": -4, "userEditedTimestampUsec": 1e300, "sharees": 1, "tasks": 0,
    });
    let raw = |name: &str, text: String| KeepFile {
        name: name.into(),
        text,
    };
    let deep = format!("{{\"listContent\":{}", "[".repeat(100_000));
    let got = read(&input(
        vec![
            file("wrong", &wrong),
            raw("Keep/cut.json", "{\"isTrashed\": fal".into()),
            raw("Keep/deep.json", deep),
            raw("Keep/list.json", "[\"isTrashed\"]".into()),
            raw(
                "Keep/huge.json",
                format!("\"isTrashed\"{}", " ".repeat(MAX_NOTE_FILE)),
            ),
            raw("Keep/other.json", "{\"kind\":\"tasks#taskLists\"}".into()),
        ],
        // One the shell didn't unpack, and one of another product.
        vec![
            entry("Keep/bomb.json", 1 << 40),
            entry("Keep/encrypted.json", 40),
            entry("Photos/x.json", 1 << 40),
        ],
    ))
    .unwrap();
    assert!(got.notes.is_empty(), "{:?}", got.notes);
    let names = |why: LeftWhy| {
        let l = got.left.iter().find(|l| l.why == why).unwrap();
        (l.count, l.names.join(" "))
    };
    assert_eq!(names(LeftWhy::Empty), (1, "wrong".into()));
    assert_eq!(names(LeftWhy::Broken), (4, "cut deep list".into()));
    assert_eq!(names(LeftWhy::TooLong), (2, "huge bomb".into()));
    // A time past the end of time is none.
    let n = one(&json!({ "createdTimestampUsec": u64::MAX }));
    assert_eq!(n.created, 1_700_000_000_654);
    assert!(n.key.starts_with("keep:#"), "{}", n.key);
}

/// A picture's place is the one it has on its note, whatever else of it is there: of a Google
/// Takeout in several zips one may be picked first, and all of them later.
#[test]
fn a_picture_keeps_its_place_when_another_is_missing() {
    let files = || {
        let on = json!({ "attachments": [
            { "filePath": "1.jpg" }, { "filePath": "1.jpg" }, { "filePath": "2.jpg" },
        ] });
        vec![file("a", &note(&on))]
    };
    let places = |entries: Vec<KeepEntry>| -> Vec<(String, usize)> {
        let read = read(&input(files(), entries)).unwrap();
        let pictures = read.notes.into_iter().flat_map(|n| n.pictures);
        pictures.map(|p| (p.name, p.place)).collect()
    };
    let (one, two) = (
        || entry("Takeout/Keep/1.jpg", 1),
        || entry("Takeout/Keep/2.jpg", 1),
    );
    assert_eq!(places(vec![two()]), [("2.jpg".to_owned(), 1)]);
    assert_eq!(
        places(vec![one(), two()]),
        [("1.jpg".to_owned(), 0), ("2.jpg".to_owned(), 1)]
    );
}

/// One big file that thousands of notes name can't fill the device.
#[test]
fn a_file_goes_on_a_few_notes_only() {
    let files: Vec<KeepFile> = (0..50_u64)
        .map(|i| {
            let paths = [
                json!({ "filePath": "a/p.png" }),
                json!({ "filePath": "b/p.png" }),
            ];
            let more = json!({ "createdTimestampUsec": 1000 + i, "attachments": paths });
            file(&format!("n{i}"), &note(&more))
        })
        .collect();
    let got = read(&input(files, vec![entry("p.png", 100_000_000 / 5)])).unwrap();
    assert_eq!(got.notes.len(), 50);
    let on: usize = got.notes.iter().map(|n| n.pictures.len()).sum();
    assert_eq!(on, 10);
    assert_eq!(whys(&got.left), [(LeftWhy::FileMissing, 40)]);
}

#[test]
fn no_file_of_keeps_is_none() {
    assert!(!is_note_text("{\"kind\":\"tasks#taskLists\"}"));
    let other = KeepFile {
        name: "Tasks.json".into(),
        text: "{\"kind\":\"tasks#taskLists\"}".into(),
    };
    assert!(preview(&input(vec![other], vec![entry("a.jpg", 1)])).is_none());
}

#[test]
fn a_note_twice_is_one_and_two_of_one_moment_are_two() {
    let a = note(&json!({}));
    let b = note(&json!({ "title": "Other" }));
    let files = vec![file("a", &a), file("a", &a), file("b", &b)];
    let keys = |files: Vec<KeepFile>| -> Vec<(String, String)> {
        read(&input(files, vec![]))
            .unwrap()
            .notes
            .into_iter()
            .map(|n| (n.key, n.title))
            .collect()
    };
    let got = keys(files.clone());
    assert_eq!(got.len(), 2);
    assert_ne!(got.first().unwrap().0, got.last().unwrap().0);
    assert!(got.iter().all(|(k, _)| k.len() <= 64));
    // Whatever order the files come in.
    assert_eq!(keys(files.into_iter().rev().collect()), got);
}

/// Notes without a time that differ only in their pictures are two; one that is there again is
/// left out and counted.
#[test]
fn a_note_left_out_as_the_same_is_said() {
    let photo = |path: &str| {
        note(&json!({
            "title": "", "textContent": "", "createdTimestampUsec": null,
            "attachments": [{ "filePath": path }],
        }))
    };
    let files = vec![
        file("a", &photo("1.jpg")),
        file("b", &photo("2.jpg")),
        file("c", &photo("2.jpg")),
    ];
    let entries = vec![entry("1.jpg", 1), entry("2.jpg", 1)];
    let got = read(&input(files.clone(), entries)).unwrap();
    assert_eq!(got.notes.len(), 2);
    assert_eq!(whys(&got.left), [(LeftWhy::Twice, 1)]);
    assert_eq!(got.left[0].names, ["Picture"]);
    // The same two whether their pictures are there or not (one zip of several).
    let mut words = files;
    for f in &mut words {
        f.text = f.text.replace("\"title\":\"\"", "\"title\":\"Photo\"");
    }
    let keys = |entries| -> BTreeSet<String> {
        let read = read(&input(words.clone(), entries)).unwrap();
        read.notes.into_iter().map(|n| n.key).collect()
    };
    let some = keys(vec![entry("1.jpg", 1)]);
    assert_eq!(some.len(), 2);
    assert_eq!(some, keys(vec![]));
}

#[test]
fn the_last_changed_is_first() {
    let at = |usec: u64, title: &str| {
        file(
            title,
            &note(&json!({
                "title": title, "createdTimestampUsec": usec, "userEditedTimestampUsec": usec,
            })),
        )
    };
    let got = read(&input(
        vec![at(1000, "old"), at(3000, "new"), at(2000, "mid")],
        vec![],
    ))
    .unwrap();
    let titles: Vec<String> = got.notes.into_iter().map(|n| n.title).collect();
    assert_eq!(titles, ["new", "mid", "old"]);
}
