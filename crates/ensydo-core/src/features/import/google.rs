//! `google-tasks.ts` `parseGoogleTasks`: a Google Takeout export of Google Tasks (takeout.google.com,
//! Tasks only: a zip with `Takeout/Tasks/Tasks.json`) read as lists. [`super::file`] brings the
//! result in, like a TickTick backup. Pure. Tests: `google-tasks.test.ts`'s, below.
//!
//! - Task lists are lists, tasks with a `parent` its subtasks, in `position` order.
//! - `notes` is the description, with the task's links (e.g. the Gmail message it came from)
//!   below it; `due` is a date (Google Tasks keeps no time in it); completed stays completed, at
//!   its time.
//! - Deleted and hidden (cleared) tasks are left out.
//!
//! The zip is the shell's to unpack (the core does no IO), as `readGoogleTasks` does: it sends
//! each entry of the zip whose name ends in `.json` (any case: Takeout localises its folder
//! names, so the content says which is Tasks), in the zip's order, as a file named `<zip>/<entry>`, leaving out an entry
//! larger than [`MAX_JSON`]; a file that isn't a zip (its first bytes aren't `PK\x03\x04`) is sent
//! as it is. [`super::file::parse_files`] uses the first file that is a Tasks export.

use ensydo_kernel::quickadd::Due;
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::zone::Zone as _;
use serde_json::{Map, Value};

use super::file::FileError;
use super::pasted::js_trim;
use super::ticktick::clip;
use super::{ImportList, ImportTask, TaskKind};
use crate::screens::zone::Tz;

/// `MAX_JSON`: more than any real Tasks.json; the shell doesn't send a bigger zip entry (64 MiB
/// unpacked), nor more than that of one zip's entries in all.
pub const MAX_JSON: usize = 64 * 1024 * 1024;

/// A task as the file has it, only its fields of the right type (`taskOf`): a broken or
/// hand-edited file can hold anything (`null` for a task, a number for a title).
#[derive(Default)]
struct GoogleTask<'a> {
    id: Option<&'a str>,
    title: Option<&'a str>,
    notes: Option<&'a str>,
    parent: Option<&'a str>,
    position: Option<&'a str>,
    status: Option<&'a str>,
    due: Option<&'a str>,
    completed: Option<&'a str>,
    updated: Option<&'a str>,
    deleted: bool,
    hidden: bool,
    links: Vec<Link<'a>>,
}

/// A link Google attached.
struct Link<'a> {
    description: Option<&'a str>,
    link: Option<&'a str>,
}

/// An empty object, for what `isObject` lets through that has no fields (an array).
static NONE: std::sync::LazyLock<Map<String, Value>> = std::sync::LazyLock::new(Map::new);

/// `isObject`: an object or an array (JS's `typeof v === 'object'`), as its fields.
fn object(v: &Value) -> Option<&Map<String, Value>> {
    match v {
        Value::Object(m) => Some(m),
        Value::Array(_) => Some(&NONE),
        _ => None,
    }
}

/// `str`: a string field.
fn str_of<'a>(o: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    o.get(key).and_then(Value::as_str)
}

/// `taskOf`.
fn task_of(t: &Map<String, Value>) -> GoogleTask<'_> {
    GoogleTask {
        id: str_of(t, "id"),
        title: str_of(t, "title"),
        notes: str_of(t, "notes"),
        parent: str_of(t, "parent"),
        position: str_of(t, "position"),
        status: str_of(t, "status"),
        due: str_of(t, "due"),
        completed: str_of(t, "completed"),
        updated: str_of(t, "updated"),
        deleted: t.get("deleted") == Some(&Value::Bool(true)),
        hidden: t.get("hidden") == Some(&Value::Bool(true)),
        links: t
            .get("links")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(object)
            .map(|l| Link {
                description: str_of(l, "description"),
                link: str_of(l, "link"),
            })
            .collect(),
    }
}

/// `Date.parse(s)` of the ISO forms Takeout writes: a date (midnight UTC), a date and time with
/// `Z` or an offset, or without one (the device's wall clock); none for what isn't one.
fn date_parse(s: &str, tz: &Tz) -> Option<f64> {
    let date = s.get(..10)?;
    let rest = s.get(10..)?;
    let ms = if rest.is_empty() {
        Tz::utc().local_ms(date, "00:00")
    } else {
        let time = rest.strip_prefix(['T', 't', ' '])?;
        let zoned = time.ends_with(['Z', 'z'])
            || time
                .get(time.len().saturating_sub(6)..)
                .is_some_and(|o| o.starts_with(['+', '-']) && o.get(3..4) == Some(":"));
        if zoned {
            let at: jiff::Timestamp = format!("{date}T{time}").parse().ok()?;
            #[expect(clippy::cast_precision_loss, reason = "ms since 1970 fit an f64")]
            let ms = at.as_millisecond() as f64;
            ms
        } else {
            tz.local_ms(date, time)
        }
    };
    (!ms.is_nan()).then_some(ms)
}

/// `isDate`: a string starting with a date that `Date.parse` reads.
fn is_date(s: &str, tz: &Tz) -> bool {
    let b = s.as_bytes();
    let digits =
        |r: std::ops::Range<usize>| b.get(r).is_some_and(|d| d.iter().all(u8::is_ascii_digit));
    digits(0..4)
        && b.get(4) == Some(&b'-')
        && digits(5..7)
        && b.get(7) == Some(&b'-')
        && digits(8..10)
        && date_parse(s, tz).is_some()
}

/// JS's `\s`.
fn is_js_space(c: char) -> bool {
    c.is_whitespace() || c == '\u{FEFF}'
}

/// `linkLines`: the links Google attached ("email": the message the task was made from), as
/// Markdown lines.
fn link_lines(links: &[Link<'_>]) -> Vec<String> {
    links
        .iter()
        .filter_map(|l| {
            let url = js_trim(l.link.unwrap_or(""));
            let scheme = url.get(..8).map(str::to_ascii_lowercase);
            let web = url
                .get(..7)
                .is_some_and(|h| h.eq_ignore_ascii_case("http://"))
                || scheme.as_deref() == Some("https://");
            if url.is_empty() || !web {
                return None;
            }
            let text = js_trim(l.description.unwrap_or(""));
            let text = if text.is_empty() { url } else { text };
            let mut escaped = String::new();
            for c in text.chars() {
                if matches!(c, '[' | ']' | '\\') {
                    escaped.push('\\');
                }
                escaped.push(c);
            }
            // `encodeURIComponent` of whitespace (parentheses it leaves as they are).
            let mut href = String::new();
            for c in url.chars() {
                if is_js_space(c) {
                    let mut buf = [0; 4];
                    for b in c.encode_utf8(&mut buf).bytes() {
                        href.push_str(&format!("%{b:02X}"));
                    }
                } else {
                    href.push(c);
                }
            }
            Some(format!("[{escaped}]({href})"))
        })
        .collect()
}

/// `parseGoogleTasks`: the lists of a `Tasks.json`'s text; `now` (ms) for a task completed
/// without a time, `tz` the device's zone for a time without an offset.
///
/// # Errors
/// [`FileError::NotIt`] when it isn't a Google Tasks export.
pub fn parse_google_tasks(text: &str, now: f64, tz: &Tz) -> Result<Vec<ImportList>, FileError> {
    let json: Value = serde_json::from_str(text.strip_prefix('\u{FEFF}').unwrap_or(text))
        .map_err(|_| FileError::NotIt)?;
    let root = json.as_object().ok_or(FileError::NotIt)?;
    if root.get("kind").and_then(Value::as_str) != Some("tasks#taskLists") {
        return Err(FileError::NotIt);
    }
    let items = root
        .get("items")
        .and_then(Value::as_array)
        .ok_or(FileError::NotIt)?;
    let now_iso = iso_string(now).map_err(|_| FileError::NotIt)?;
    let mut out = Vec::new();
    for (li, l) in items.iter().filter_map(object).enumerate() {
        let tasks: Vec<GoogleTask<'_>> = l
            .get("items")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(object)
            .map(task_of)
            .filter(|t| {
                !t.deleted
                    && !t.hidden
                    && (!js_trim(t.title.unwrap_or("")).is_empty()
                        || !js_trim(t.notes.unwrap_or("")).is_empty())
            })
            .collect();
        // Positions are zero-padded numbers, among siblings: as strings they sort right (as
        // numbers they're too long for a double). Ties keep the file's order (a stable sort).
        let mut sorted: Vec<&GoogleTask<'_>> = tasks.iter().collect();
        sorted.sort_by(|a, b| {
            let (pa, pb) = (a.position.unwrap_or(""), b.position.unwrap_or(""));
            let units = |s: &str| s.encode_utf16().count();
            units(pa)
                .cmp(&units(pb))
                .then_with(|| pa.encode_utf16().cmp(pb.encode_utf16()))
        });
        let tasks = sorted
            .into_iter()
            .enumerate()
            .map(|(order, t)| {
                let notes = js_trim(t.notes.unwrap_or(""));
                let first = notes.split('\n').next().unwrap_or("");
                let own_title = js_trim(t.title.unwrap_or(""));
                let title = if own_title.is_empty() {
                    clip(first, 200)
                } else {
                    own_title.to_owned()
                };
                // Without a title the first line is it; one that's cut to fit stays whole in the
                // notes.
                let rest = if own_title.is_empty() && title == first {
                    js_trim(notes.get(first.len()..).unwrap_or("")).to_owned()
                } else {
                    notes.to_owned()
                };
                let body: Vec<String> = std::iter::once(rest)
                    .chain(link_lines(&t.links))
                    .filter(|s| !s.is_empty())
                    .collect();
                let done = t.status == Some("completed");
                let completed_at = done.then(|| {
                    [t.completed, t.updated]
                        .into_iter()
                        .flatten()
                        .find(|s| is_date(s, tz))
                        .and_then(|s| date_parse(s, tz))
                        .and_then(|ms| iso_string(ms).ok())
                        .unwrap_or_else(|| now_iso.clone())
                });
                ImportTask {
                    key: t
                        .id
                        .filter(|id| !id.is_empty())
                        .map_or_else(|| format!("{li}:{order}"), str::to_owned),
                    parent_key: t.parent.filter(|p| !p.is_empty()).map(str::to_owned),
                    kind: TaskKind::Task,
                    title,
                    body: body.join("\n\n"),
                    completed_at,
                    // The date as Google shows it: it stores it as midnight UTC.
                    start: t.due.filter(|d| is_date(d, tz)).map(|d| Due {
                        date: d.get(..10).unwrap_or(d).to_owned(),
                        time: None,
                    }),
                    order,
                    ..ImportTask::default()
                }
            })
            .collect();
        let name = js_trim(str_of(l, "title").unwrap_or(""));
        out.push(ImportList {
            name: if name.is_empty() {
                "Google Tasks".to_owned()
            } else {
                name.to_owned()
            },
            tasks,
            ..ImportList::default()
        });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    //! The web's `google-tasks.test.ts`, with the same exports.

    use serde_json::json;

    use super::*;

    /// 2026-12-16 12:00 UTC.
    const NOW: f64 = 1_797_422_400_000.0;

    fn parse(text: &str) -> Result<Vec<ImportList>, FileError> {
        parse_google_tasks(text, NOW, &Tz::named("Europe/Berlin"))
    }

    /// Shaped like Takeout's Tasks.json (2026): lists with their tasks, subtasks by `parent`.
    fn takeout() -> Value {
        json!({
          "kind": "tasks#taskLists",
          "items": [
            {
              "kind": "tasks#taskList", "id": "MDE0NjQ5NTk5", "title": "My Tasks",
              "updated": "2026-10-30T08:12:44.120Z",
              "items": [
                {
                  "kind": "tasks#task", "id": "b2", "title": "Book flights",
                  "updated": "2026-10-29T10:00:00.000Z",
                  "selfLink": "https://www.googleapis.com/tasks/v1/lists/MDE0NjQ5NTk5/tasks/b2",
                  "position": "00000000000000000001", "status": "needsAction",
                  "due": "2026-11-14T00:00:00.000Z",
                  "links": [{
                    "type": "email", "description": "Your trip [Lisbon]",
                    "link": "https://mail.google.com/mail/#all/18f0c"
                  }]
                },
                {
                  "kind": "tasks#task", "id": "a1", "title": "Renew passport",
                  "notes": "Photos first\nBring the old one",
                  "updated": "2026-10-28T09:00:00.000Z",
                  "position": "00000000000000000000", "status": "needsAction"
                },
                {
                  "kind": "tasks#task", "id": "a1-2", "title": "Fill in the form", "parent": "a1",
                  "position": "00000000000000000001", "status": "completed",
                  "completed": "2026-10-29T18:30:00.000Z", "updated": "2026-10-29T18:30:00.000Z"
                },
                {
                  "kind": "tasks#task", "id": "a1-1", "title": "Get photos", "parent": "a1",
                  "position": "00000000000000000000", "status": "needsAction"
                },
                {
                  "kind": "tasks#task", "id": "gone", "title": "Deleted one",
                  "position": "00000000000000000002", "status": "needsAction", "deleted": true
                },
                {
                  "kind": "tasks#task", "id": "cleared", "title": "Cleared when done",
                  "position": "00000000000000000003", "status": "completed",
                  "completed": "2026-09-01T07:00:00.000Z", "hidden": true
                },
                { "kind": "tasks#task", "id": "empty", "title": "", "position": "00000000000000000004" }
              ]
            },
            { "kind": "tasks#taskList", "id": "X2", "title": "Shopping", "updated": "2026-10-01T00:00:00Z" }
          ]
        })
    }

    fn titles(l: &ImportList) -> Vec<&str> {
        let mut t: Vec<&ImportTask> = l.tasks.iter().collect();
        t.sort_by_key(|t| t.order);
        t.into_iter().map(|t| t.title.as_str()).collect()
    }

    #[test]
    fn reads_lists_subtasks_notes_links_dates_and_completion_in_order() {
        let lists = parse(&takeout().to_string()).unwrap();
        let (mine, shopping) = (&lists[0], &lists[1]);
        assert_eq!(mine.name, "My Tasks");
        assert_eq!(mine.folder, None);
        assert_eq!(shopping.name, "Shopping");
        assert!(shopping.tasks.is_empty());
        // Deleted, cleared and empty tasks are left out; parents and siblings by position.
        assert_eq!(
            titles(mine),
            [
                "Renew passport",
                "Get photos",
                "Book flights",
                "Fill in the form"
            ]
        );
        let by = |k: &str| mine.tasks.iter().find(|t| t.key == k).unwrap();
        assert_eq!(by("a1").parent_key, None);
        assert_eq!(by("a1").body, "Photos first\nBring the old one");
        assert_eq!(by("a1").completed_at, None);
        assert_eq!(by("a1").start, None);
        assert!(by("a1-1").order < by("a1-2").order);
        assert_eq!(by("a1-2").parent_key.as_deref(), Some("a1"));
        assert_eq!(
            by("a1-2").completed_at.as_deref(),
            Some("2026-10-29T18:30:00.000Z")
        );
        let b2 = by("b2");
        assert_eq!(
            b2.start,
            Some(Due {
                date: "2026-11-14".into(),
                time: None
            })
        );
        assert_eq!(
            b2.body,
            r"[Your trip \[Lisbon\]](https://mail.google.com/mail/#all/18f0c)"
        );
        assert_eq!(b2.kind, TaskKind::Task);
        assert_eq!(b2.priority, 0);
    }

    #[test]
    fn uses_the_notes_when_a_task_has_no_title_and_positions_longer_than_a_double() {
        let lists = parse(
            &json!({
              "kind": "tasks#taskLists",
              "items": [{
                "title": "",
                "items": [
                  { "id": "z", "title": "Last", "position": "09223372036854775807" },
                  { "id": "y", "title": "First", "position": "09223372036854775806" },
                  { "id": "n", "notes": "Call Ann\nabout Sunday", "position": "09223372036854775808" }
                ]
              }]
            })
            .to_string(),
        )
        .unwrap();
        assert_eq!(lists[0].name, "Google Tasks");
        assert_eq!(titles(&lists[0]), ["First", "Last", "Call Ann"]);
        let n = lists[0].tasks.iter().find(|t| t.key == "n").unwrap();
        assert_eq!(n.body, "about Sunday");
    }

    #[test]
    fn refuses_what_is_not_a_tasks_export() {
        assert_eq!(parse("a,b\n1,2"), Err(FileError::NotIt));
        assert_eq!(
            parse(r#"{"kind":"calendar#events","items":[]}"#),
            Err(FileError::NotIt)
        );
    }

    // Found by import.property.test.ts (u6vvre0Z): a TypeError instead of what could be read.
    #[test]
    fn reads_what_it_can_of_a_broken_export() {
        let lists = parse(
            &json!({
              "kind": "tasks#taskLists",
              "items": [
                null,
                { "title": 7, "items": [null, 3, { "id": "a", "title": "Milk", "notes": 5, "links": [null] }] }
              ]
            })
            .to_string(),
        )
        .unwrap();
        assert_eq!(lists.len(), 1);
        assert_eq!(lists[0].name, "Google Tasks");
        let tasks: Vec<_> = lists[0]
            .tasks
            .iter()
            .map(|t| (t.title.as_str(), t.body.as_str()))
            .collect();
        assert_eq!(tasks, [("Milk", "")]);
    }

    #[test]
    fn a_completed_task_without_a_time_is_done_now_and_links_keep_their_parentheses() {
        let lists = parse(
            &json!({
              "kind": "tasks#taskLists",
              "items": [{ "title": "L", "items": [{
                "id": "a", "title": "Done", "status": "completed", "completed": "soon",
                "links": [
                  { "link": "https://example.com/a b(c)" },
                  { "link": "ftp://example.com", "description": "not the web" }
                ]
              }] }]
            })
            .to_string(),
        )
        .unwrap();
        let t = &lists[0].tasks[0];
        assert_eq!(t.completed_at.as_deref(), Some("2026-12-16T12:00:00.000Z"));
        assert_eq!(
            t.body,
            "[https://example.com/a b(c)](https://example.com/a%20b(c))"
        );
    }

    #[test]
    fn a_long_first_line_that_names_a_task_stays_whole_in_its_notes() {
        let line = format!("{}the end", "word ".repeat(40));
        let task = |notes: &str| {
            let list = json!({ "title": "L", "items": [{ "id": "a", "notes": notes }] });
            let file = json!({ "kind": "tasks#taskLists", "items": [list] });
            parse(&file.to_string())
                .unwrap_or_default()
                .remove(0)
                .tasks
                .remove(0)
        };
        let long = task(&format!("{line}\nmore"));
        assert_eq!(long.title, "word ".repeat(40));
        assert_eq!(long.body, format!("{line}\nmore"));
        let short = task("Buy milk\nmore");
        assert_eq!(
            (short.title.as_str(), short.body.as_str()),
            ("Buy milk", "more")
        );
    }
}
