//! `vtodo.ts` `parseVtodo`: iCalendar files (.ics) with VTODO items (Nextcloud Tasks, Tasks.org,
//! Thunderbird and anything synced over CalDAV) read as lists, one per file, named by
//! X-WR-CALNAME, else by the file's name; events are skipped. Read through the kernel's
//! iCalendar reader ([`ensydo_kernel::calendar::ics`], ical.js's `ICAL.parse` as the web reads
//! them). [`super::file`] brings the result in. Pure. Tests: `vtodo.test.ts`'s, below.
//!
//! - DTSTART is the start date, DUE the deadline (the start, for a repeating task without
//!   DTSTART: our repeats step the start); dates stay dates, times move to the device's time zone
//!   (floating times stay as written, as do TZIDs this device doesn't know).
//! - RRULE: what our repeats have (every n days/weeks on weekdays/months/years, the last of the
//!   month, COUNT, UNTIL); anything else ("the second Tuesday") repeats as the plain frequency and
//!   the rule goes into the description.
//! - VALARM: reminders before the start, or before the deadline when they're related to the end
//!   (or there's no start).
//! - PRIORITY 1–4 high, 5 medium, 6–9 low. CATEGORIES are tags.
//! - STATUS COMPLETED (or a COMPLETED time, or 100 %) is done, CANCELLED closed.
//! - RELATED-TO (parent) makes subtasks. X-APPLE-SORT-ORDER, if present, is the order.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::calendar::ics::{self, Component, Property, Time, Value as IcsValue};
use ensydo_kernel::quickadd::{self, Due, JsDate};
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::tags::MAX_TAGS;
use ensydo_kernel::zone::Zone as _;
use serde_json::{Value, json};

use super::file::FileError;
use super::pasted::js_trim;
use super::ticktick::{clip, js_number, parse_repeat};
use super::{ImportList, ImportTask, TaskKind};
use crate::screens::task::MAX_REMINDERS;
use crate::screens::zone::Tz;

/// `String(n).padStart(2, '0')`.
fn pad(n: i64) -> String {
    format!("{n:02}")
}

/// A Time's date as written (`${t.year}-${pad(t.month)}-${pad(t.day)}`).
fn date_of(t: &Time) -> String {
    format!("{}-{}-{}", t.year, pad(t.month), pad(t.day))
}

#[expect(clippy::cast_precision_loss, reason = "date fields are small")]
fn fields(t: &Time) -> [f64; 6] {
    [
        t.year as f64,
        (t.month - 1) as f64,
        t.day as f64,
        t.hour as f64,
        t.minute as f64,
        t.second as f64,
    ]
}

/// `new Date(y, m - 1, d, h, mi, s)` in `tz`: the time on the wall clock there.
fn wall_ms(t: &Time, tz: &Tz) -> f64 {
    let [y, m, d, h, mi, s] = fields(t);
    JsDate::local(&quickadd::Zone::new(tz.clone()), y, m, d, h, mi, s, 0.0).time()
}

/// `instantOf`: a DATE or DATE-TIME property's value as an instant (ms); none when it's
/// floating or in a zone this device doesn't know.
fn instant_of(prop: &Property, t: &Time) -> Option<f64> {
    if t.utc {
        let [y, m, d, h, mi, s] = fields(t);
        return Some(JsDate::utc(y, m, d, h, mi, s, 0.0));
    }
    let zone = Tz::get(prop.param("tzid")?)?;
    Some(wall_ms(t, &zone))
}

/// `toJSDate()`: UTC's, else the device's wall clock.
fn js_date(t: &Time, tz: &Tz) -> f64 {
    if t.utc {
        let [y, m, d, h, mi, s] = fields(t);
        JsDate::utc(y, m, d, h, mi, s, 0.0)
    } else {
        wall_ms(t, tz)
    }
}

/// A property's first value, decorated; a value ical.js can't read fails the file, as it throws.
fn first(prop: &Property) -> Result<Option<IcsValue>, FileError> {
    prop.first().map_err(|_| FileError::NotIt)
}

/// `dueOf`: DTSTART or DUE as our floating date, with the time in the device's zone.
fn due_of(comp: &Component, name: &str, tz: &Tz) -> Result<Option<Due>, FileError> {
    let Some(prop) = comp.prop(name) else {
        return Ok(None);
    };
    let Some(IcsValue::Time(t)) = first(prop)? else {
        return Ok(None);
    };
    if t.is_date {
        return Ok(Some(Due {
            date: date_of(&t),
            time: None,
        }));
    }
    Ok(Some(match instant_of(prop, &t) {
        Some(at) => Due {
            date: tz.local_date(at),
            time: Some(tz.local_time(at)),
        },
        None => Due {
            date: date_of(&t),
            time: Some(format!("{}:{}", pad(t.hour), pad(t.minute))),
        },
    }))
}

/// `epochOf`: our due as an instant on this device (midnight if it has no time).
fn epoch_of(d: &Due, tz: &Tz) -> f64 {
    tz.local_ms(&d.date, d.time.as_deref().unwrap_or("00:00"))
}

/// `fits`: minutes from the due time, in the range our reminders have.
fn fits(m: f64) -> bool {
    (-60.0 * 24.0 * 366.0..=60.0 * 24.0).contains(&m)
}

/// `alarmsOf`: the VALARMs as minutes before the start, and before the deadline.
fn alarms_of(
    comp: &Component,
    start: Option<&Due>,
    deadline: Option<&Due>,
    tz: &Tz,
) -> Result<(Vec<i64>, Vec<i64>), FileError> {
    let (mut to_start, mut to_end) = (Vec::new(), Vec::new());
    for alarm in comp.comps_named("valarm") {
        let Some(prop) = alarm.prop("trigger") else {
            continue;
        };
        let (minutes, end) = match first(prop)? {
            Some(IcsValue::Duration(secs)) => {
                let related = prop.param("related").unwrap_or("START").to_uppercase();
                let end = if related == "END" {
                    deadline.is_some()
                } else {
                    start.is_none()
                };
                #[expect(clippy::cast_precision_loss, reason = "seconds of an alarm")]
                let minutes = secs as f64 / 60.0;
                (minutes, end)
            }
            // An absolute time: before the start if there's one, else before the deadline.
            Some(IcsValue::Time(t)) => {
                let Some(anchor) = start.or(deadline) else {
                    continue;
                };
                let at = instant_of(prop, &t).unwrap_or_else(|| js_date(&t, tz));
                ((at - epoch_of(anchor, tz)) / 60_000.0, start.is_none())
            }
            _ => continue,
        };
        // Math.round
        let minutes = (minutes + 0.5).floor();
        let has = if end { deadline } else { start };
        if has.is_none() || !fits(minutes) {
            continue;
        }
        #[expect(
            clippy::cast_possible_truncation,
            reason = "a whole number of minutes within a year"
        )]
        let minutes = minutes as i64;
        let list = if end { &mut to_end } else { &mut to_start };
        if !list.contains(&minutes) && list.len() < MAX_REMINDERS {
            list.push(minutes);
        }
    }
    Ok((to_start, to_end))
}

/// `KNOWN`: the RRULE parts our repeats carry (anything else goes into the description).
const KNOWN: [&str; 7] = [
    "FREQ",
    "INTERVAL",
    "BYDAY",
    "WKST",
    "COUNT",
    "UNTIL",
    "BYMONTHDAY",
];

/// `/^(?:[A-Z]{2},?)+$/i`: weekdays without a number.
fn plain_days(s: &str) -> bool {
    let day = |p: &str| {
        !p.is_empty() && p.len().is_multiple_of(2) && p.bytes().all(|b| b.is_ascii_alphabetic())
    };
    let pieces: Vec<&str> = s.split(',').collect();
    match pieces.split_last() {
        Some((last, init)) => {
            init.iter().all(|p| day(p)) && (day(last) || (last.is_empty() && !init.is_empty()))
        }
        None => false,
    }
}

/// `repeatOf`: the repeat, and the rule itself when ours can't say all of it.
fn repeat_of(
    comp: &Component,
    anchor: Option<&Due>,
) -> Result<(Option<Value>, Option<String>), FileError> {
    let Some(IcsValue::Recur(recur)) = comp.prop("rrule").map(first).transpose()?.flatten() else {
        return Ok((None, None));
    };
    let Some(anchor) = anchor else {
        return Ok((None, None));
    };
    let rule = recur.to_ical();
    let Some(base) = parse_repeat(&rule) else {
        return Ok((None, Some(rule)));
    };
    let parts: Vec<(&str, Option<&str>)> = rule
        .split(';')
        .map(|p| {
            let mut kv = p.split('=');
            (kv.next().unwrap_or(""), kv.next())
        })
        .collect();
    let part = |k: &str| {
        parts
            .iter()
            .rev()
            .find(|(n, _)| *n == k)
            .and_then(|(_, v)| *v)
    };
    let freq = base.get("freq").and_then(Value::as_str);
    let int = |s: &str| js_trim(s).parse::<i64>().ok();
    let day = int(anchor.date.get(8..).unwrap_or(""));
    let plain = parts
        .iter()
        .all(|(k, _)| KNOWN.contains(&k.to_uppercase().as_str()))
        && part("BYDAY").is_none_or(|d| d.is_empty() || (freq == Some("weekly") && plain_days(d)))
        && part("BYMONTHDAY").is_none_or(|d| {
            d.is_empty()
                || (freq == Some("monthly") && (d == "-1" || (int(d).is_some() && int(d) == day)))
        });
    let mut repeat = base;
    if let Some(r) = repeat.as_object_mut() {
        if recur.count() != 0 {
            r.insert("left".into(), json!(recur.count().clamp(1, 9999)));
        }
        if let Some(until) = recur.until().map_err(|_| FileError::NotIt)? {
            r.insert("until".into(), json!(date_of(&until)));
        }
    }
    Ok((Some(repeat), (!plain).then_some(rule)))
}

/// `PRIORITY`: 1–4 high, 5 medium, 6–9 low.
fn priority(p: i64) -> u8 {
    match p {
        1..=4 => 3,
        5 => 2,
        6..=9 => 1,
        _ => 0,
    }
}

/// The integer type's `fromICAL` (`parseInt`, NaN as 0).
fn integer(comp: &Component, name: &str) -> i64 {
    let s = comp.string(name);
    let s = js_trim(&s);
    let (neg, digits) = match s.strip_prefix('-') {
        Some(d) => (true, d),
        None => (false, s.strip_prefix('+').unwrap_or(s)),
    };
    let end = digits
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(digits.len());
    let n: i64 = digits.get(..end).and_then(|d| d.parse().ok()).unwrap_or(0);
    if neg { -n } else { n }
}

/// `text`: a property's first value as a trimmed string.
fn text(comp: &Component, name: &str) -> String {
    js_trim(&comp.string(name)).to_owned()
}

/// `calendarsOf`: the file's calendars (a file may hold several VCALENDARs).
fn calendars_of(source: &str) -> Result<Vec<Component>, FileError> {
    let source = source.strip_prefix('\u{FEFF}').unwrap_or(source);
    let source = source.replace("\r\n", "\n").replace('\r', "\n");
    let out: Vec<Component> = ics::parse(&source)
        .map_err(|_| FileError::NotIt)?
        .into_iter()
        .filter(|c| c.name() == "vcalendar")
        .collect();
    if out.is_empty() {
        return Err(FileError::NotIt);
    }
    Ok(out)
}

/// The list's name when the file has none: the file's without `.ics` (`.ical`, `.ifb`,
/// `.icalendar`, any case).
fn name_of_file(file_name: &str) -> &str {
    let lower = file_name.to_ascii_lowercase();
    let stem = [".ics", ".ical", ".ifb", ".icalendar"]
        .into_iter()
        .find(|ext| lower.ends_with(ext))
        .and_then(|ext| file_name.get(..file_name.len() - ext.len()))
        .unwrap_or(file_name);
    js_trim(stem)
}

/// A task read, with what orders it.
struct Read {
    task: ImportTask,
    sort: Option<f64>,
    index: usize,
}

/// `parseVtodo`: one .ics file as a list; `file_name` names it when the file doesn't. `now` (ms)
/// for a task done without a time; `tz` the device's zone.
///
/// # Errors
/// [`FileError::NotIt`] if it isn't an iCalendar file (or one ical.js can't read),
/// [`FileError::NoTasks`] if it has no VTODOs.
pub fn parse_vtodo(
    source: &str,
    file_name: &str,
    now: f64,
    tz: &Tz,
) -> Result<ImportList, FileError> {
    let calendars = calendars_of(source)?;
    let name = calendars
        .iter()
        .map(|c| text(c, "x-wr-calname"))
        .find(|n| !n.is_empty())
        .or_else(|| Some(name_of_file(file_name).to_owned()).filter(|n| !n.is_empty()))
        .unwrap_or_else(|| "Tasks".to_owned());
    let todos: Vec<&Component> = calendars
        .iter()
        .flat_map(|c| c.comps_named("vtodo"))
        // Changed occurrences of a repeating task: the task itself is the one to bring over.
        .filter(|c| !c.has("recurrence-id"))
        .collect();
    if todos.is_empty() {
        return Err(FileError::NoTasks);
    }
    let now_iso = iso_string(now).map_err(|_| FileError::NotIt)?;
    let mut seen: BTreeSet<String> = BTreeSet::new();
    // For each UID, how many marks its next repeat starts at: every shorter key is taken.
    let mut marks: BTreeMap<String, usize> = BTreeMap::new();
    let mut read: Vec<Read> = Vec::new();
    for (index, comp) in todos.into_iter().enumerate() {
        let description = text(comp, "description");
        let summary = text(comp, "summary");
        let title = if summary.is_empty() {
            js_trim(&clip(description.split('\n').next().unwrap_or(""), 200)).to_owned()
        } else {
            summary
        };
        if title.is_empty() {
            continue;
        }
        let mut key = text(comp, "uid");
        if key.is_empty() {
            key = format!("#{index}");
        }
        // A repeated UID gets `'` marks until it's free. The search goes on where the UID's
        // last one ended, or very many repeats take cubic time.
        let next = marks.entry(key.clone()).or_insert(0);
        key.extend(std::iter::repeat_n('\'', *next));
        while seen.contains(&key) {
            key.push('\'');
            *next += 1;
        }
        *next += 1;
        seen.insert(key.clone());
        let parent = comp
            .props_named("related-to")
            .find(|p| p.param("reltype").unwrap_or("PARENT").to_uppercase() == "PARENT")
            .and_then(|p| p.first_str())
            .map(|p| js_trim(p).to_owned())
            .filter(|p| !p.is_empty());
        let mut start = due_of(comp, "dtstart", tz)?;
        let mut deadline = due_of(comp, "due", tz)?;
        let (repeat, rest) = repeat_of(comp, start.as_ref().or(deadline.as_ref()))?;
        // Our repeats step the start date: a repeating task with only a DUE starts on it instead.
        if repeat.is_some() && start.is_none() {
            start = deadline.take();
        }
        let (reminders, deadline_reminders) =
            alarms_of(comp, start.as_ref(), deadline.as_ref(), tz)?;
        let status = text(comp, "status").to_uppercase();
        let completed = match comp.prop("completed") {
            Some(prop) => match first(prop)? {
                Some(IcsValue::Time(t)) => Some((prop, t)),
                _ => None,
            },
            None => None,
        };
        let cancelled = status == "CANCELLED";
        let done = cancelled
            || status == "COMPLETED"
            || completed.is_some()
            || integer(comp, "percent-complete") == 100;
        let completed_at = done.then(|| {
            completed
                .map(|(prop, t)| instant_of(prop, &t).unwrap_or_else(|| js_date(&t, tz)))
                .and_then(|ms| iso_string(ms).ok())
                .unwrap_or_else(|| now_iso.clone())
        });
        let mut tags: Vec<String> = Vec::new();
        for p in comp.props_named("categories") {
            for v in p.all().map_err(|_| FileError::NotIt)? {
                let IcsValue::Str(t) = v else { continue };
                let t = js_trim(&t);
                let t = t.strip_prefix('#').unwrap_or(t);
                if !t.is_empty() && !tags.iter().any(|x| x == t) {
                    tags.push(t.to_owned());
                }
            }
        }
        tags.truncate(MAX_TAGS);
        let url = text(comp, "url");
        let location = text(comp, "location");
        let body: Vec<String> = [
            if description == title {
                String::new()
            } else {
                description
            },
            location,
            url,
            rest.map(|r| format!("Repeats: RRULE:{r}"))
                .unwrap_or_default(),
        ]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect();
        let sort = comp.has("x-apple-sort-order").then(|| {
            let v = comp.string("x-apple-sort-order");
            js_number(&v)
        });
        read.push(Read {
            task: ImportTask {
                key,
                parent_key: parent,
                kind: TaskKind::Task,
                title,
                body: body.join("\n\n"),
                completed_at,
                cancelled,
                start,
                reminders,
                deadline,
                deadline_reminders,
                repeat,
                priority: priority(integer(comp, "priority")),
                tags,
                ..ImportTask::default()
            },
            sort: sort.filter(|s| s.is_finite()),
            index,
        });
    }
    // X-APPLE-SORT-ORDER first (smaller first), the rest in the file's order after them.
    read.sort_by(|a, b| {
        a.sort
            .is_none()
            .cmp(&b.sort.is_none())
            .then_with(|| {
                a.sort
                    .unwrap_or(0.0)
                    .partial_cmp(&b.sort.unwrap_or(0.0))
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .then_with(|| a.index.cmp(&b.index))
    });
    let tasks = read
        .into_iter()
        .enumerate()
        .map(|(order, r)| ImportTask { order, ..r.task })
        .collect();
    Ok(ImportList {
        name,
        tasks,
        ..ImportList::default()
    })
}

#[cfg(test)]
mod tests {
    //! `vtodo.test.ts`'s cases, on its fixtures, in Berlin.

    use super::*;

    const NOW: f64 = 1_793_000_000_000.0;
    const NEXTCLOUD: &str =
        include_str!("../../../../../apps/web/src/lib/test-fixtures/nextcloud-tasks.ics");
    const THUNDERBIRD: &str =
        include_str!("../../../../../apps/web/src/lib/test-fixtures/thunderbird.ics");

    fn parse(source: &str, name: &str) -> Result<ImportList, FileError> {
        parse_vtodo(source, name, NOW, &Tz::named("Europe/Berlin"))
    }

    fn due(date: &str, time: Option<&str>) -> Option<Due> {
        Some(Due {
            date: date.into(),
            time: time.map(Into::into),
        })
    }

    fn ics(lines: &[&str]) -> String {
        let mut all = vec!["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN"];
        all.extend_from_slice(lines);
        all.push("END:VCALENDAR");
        all.join("\r\n")
    }

    fn todo<'a>(lines: &[&'a str]) -> Vec<&'a str> {
        let mut all = vec!["BEGIN:VTODO", "DTSTAMP:20261101T000000Z"];
        all.extend_from_slice(lines);
        all.push("END:VTODO");
        all
    }

    fn by<'a>(list: &'a ImportList, title: &str) -> &'a ImportTask {
        list.tasks.iter().find(|t| t.title == title).unwrap()
    }

    #[test]
    fn a_nextcloud_export_is_one_list_named_by_x_wr_calname_without_the_events() {
        let list = parse(NEXTCLOUD, "personal.ics").unwrap();
        assert_eq!(list.name, "Haushalt");
        assert_eq!(list.folder, None);
        let titles: Vec<&str> = list.tasks.iter().map(|t| t.title.as_str()).collect();
        assert_eq!(
            titles,
            [
                "Müll rausbringen",
                "Steuererklärung abgeben",
                "Belege sortieren",
                "Elternabend",
                "Alte Fahrradreifen entsorgen"
            ]
        );
        let order: Vec<usize> = list.tasks.iter().map(|t| t.order).collect();
        assert_eq!(order, [0, 1, 2, 3, 4]);
    }

    #[test]
    fn reads_start_deadline_reminders_priority_tags_and_description() {
        let list = parse(NEXTCLOUD, "personal.ics").unwrap();
        let t = by(&list, "Steuererklärung abgeben");
        assert_eq!(t.start, due("2026-11-10", Some("09:00")));
        assert_eq!(t.deadline, due("2026-11-15", Some("18:00")));
        assert_eq!(t.reminders, [-30]);
        assert_eq!(t.deadline_reminders, [-1440]);
        assert_eq!(t.priority, 3);
        assert_eq!(t.tags, ["Finanzen", "Papierkram"]);
        assert_eq!(
            t.body,
            "Belege liegen im Ordner, Elster-Zugang im Passwortmanager."
        );
        assert_eq!(t.completed_at, None);
        assert_eq!(t.repeat, None);
    }

    #[test]
    fn makes_subtasks_from_related_to_and_reads_completed_ones() {
        let list = parse(NEXTCLOUD, "personal.ics").unwrap();
        let sub = by(&list, "Belege sortieren");
        assert_eq!(
            sub.parent_key.as_deref(),
            Some(by(&list, "Steuererklärung abgeben").key.as_str())
        );
        assert_eq!(
            sub.completed_at.as_deref(),
            Some("2026-10-27T16:30:00.000Z")
        );
        assert!(!sub.cancelled);
    }

    #[test]
    fn starts_a_repeating_task_without_dtstart_on_its_due() {
        let list = parse(NEXTCLOUD, "personal.ics").unwrap();
        let t = by(&list, "Müll rausbringen");
        assert_eq!(t.start, due("2026-11-04", None));
        assert_eq!(t.deadline, None);
        assert_eq!(
            t.repeat,
            Some(json!({"freq": "weekly", "interval": 1, "days": [3]}))
        );
        assert_eq!(t.priority, 2);
    }

    #[test]
    fn keeps_a_rule_ours_cannot_say_in_the_description_with_its_count() {
        let list = parse(NEXTCLOUD, "personal.ics").unwrap();
        let t = by(&list, "Elternabend");
        assert_eq!(t.start, due("2026-11-12", None));
        assert_eq!(
            t.repeat,
            Some(json!({"freq": "monthly", "interval": 1, "left": 6}))
        );
        assert_eq!(t.body, "Repeats: RRULE:FREQ=MONTHLY;COUNT=6;BYDAY=2TH");
        assert_eq!(t.priority, 1);
    }

    #[test]
    fn closes_cancelled_tasks() {
        let list = parse(NEXTCLOUD, "personal.ics").unwrap();
        let t = by(&list, "Alte Fahrradreifen entsorgen");
        assert!(t.cancelled);
        assert!(t.completed_at.is_some());
    }

    #[test]
    fn a_thunderbird_export_is_named_by_the_file_and_moves_utc_times_to_the_device() {
        let list = parse(THUNDERBIRD, "Aufgaben.ics").unwrap();
        assert_eq!(list.name, "Aufgaben");
        assert_eq!(list.tasks.len(), 2);
        let t = list.tasks.first().unwrap();
        assert_eq!(t.start, None);
        assert_eq!(t.deadline, due("2026-11-03", Some("09:00")));
        assert_eq!(t.deadline_reminders, [-30]);
        assert!(t.reminders.is_empty());
        assert_eq!(t.priority, 3);
        assert_eq!(t.body, "https://praxis.example/termine");
        let t = &list.tasks[1];
        assert_eq!(
            t.repeat,
            Some(json!({"freq": "yearly", "interval": 1, "until": "2030-01-15"}))
        );
        assert_eq!(t.body, "Werkstatt Huber\nTel. 0123 45678");
    }

    #[test]
    fn keeps_floating_times_as_written_and_ignores_changed_occurrences() {
        let mut lines = todo(&["UID:a", "SUMMARY:Floating", "DTSTART:20261201T073000"]);
        lines.extend(todo(&[
            "UID:a",
            "RECURRENCE-ID:20261208T073000",
            "SUMMARY:Moved occurrence",
        ]));
        let list = parse(&ics(&lines), "").unwrap();
        assert_eq!(list.name, "Tasks");
        assert_eq!(list.tasks.len(), 1);
        assert_eq!(
            list.tasks.first().unwrap().start,
            due("2026-12-01", Some("07:30"))
        );
    }

    #[test]
    fn keeps_the_last_day_of_the_month_and_drops_reminders_without_a_date() {
        let mut lines = todo(&[
            "UID:m",
            "SUMMARY:Rent",
            "DTSTART;VALUE=DATE:20261130",
            "RRULE:FREQ=MONTHLY;BYMONTHDAY=-1",
        ]);
        lines.extend(todo(&[
            "UID:n",
            "SUMMARY:No date",
            "BEGIN:VALARM",
            "TRIGGER:-PT5M",
            "END:VALARM",
        ]));
        let list = parse(&ics(&lines), "rent.ics").unwrap();
        let rent = list.tasks.first().unwrap();
        let repeat = rent.repeat.as_ref().unwrap();
        assert_eq!(repeat["freq"], "monthly");
        assert_eq!(repeat["last"], true);
        assert_eq!(rent.body, "");
        let none = &list.tasks[1];
        assert!(none.reminders.is_empty());
        assert!(none.deadline_reminders.is_empty());
    }

    #[test]
    fn takes_the_title_from_the_description_without_a_summary_and_keys_are_unique() {
        let mut lines = todo(&["UID:x", "DESCRIPTION:Call Anna\\nabout the trip"]);
        lines.extend(todo(&["UID:x", "SUMMARY:Two"]));
        let list = parse(&ics(&lines), "x.ics").unwrap();
        let titles: Vec<&str> = list.tasks.iter().map(|t| t.title.as_str()).collect();
        assert_eq!(titles, ["Call Anna", "Two"]);
        let keys: BTreeSet<&str> = list.tasks.iter().map(|t| t.key.as_str()).collect();
        assert_eq!(keys.len(), 2);
    }

    #[test]
    fn a_file_that_is_no_calendar_and_a_calendar_without_tasks_fail() {
        assert_eq!(
            parse("Title,List Name\nfoo,bar", "a.csv").err(),
            Some(FileError::NotIt)
        );
        let events = ics(&[
            "BEGIN:VEVENT",
            "UID:e",
            "DTSTART:20261101T100000Z",
            "END:VEVENT",
        ]);
        assert_eq!(parse(&events, "e.ics").err(), Some(FileError::NoTasks));
    }

    #[test]
    fn names_a_list_by_its_file_without_the_extension() {
        assert_eq!(name_of_file("Work.ICS"), "Work");
        assert_eq!(name_of_file(" home .ics"), "home");
        assert_eq!(name_of_file("notes"), "notes");
        assert!(plain_days("MO,WE,"));
        assert!(plain_days("MOWE"));
        assert!(!plain_days("2TU"));
        assert!(!plain_days(",MO"));
        assert!(!plain_days(""));
    }

    #[test]
    fn very_many_tasks_with_one_uid_get_distinct_keys_quickly() {
        let mut lines = Vec::new();
        // A UID that looks like a marked repeat, among them.
        lines.extend(todo(&["UID:same''", "SUMMARY:Marked"]));
        for _ in 0..20_000 {
            lines.extend(todo(&["UID:same", "SUMMARY:Again"]));
        }
        lines.extend(todo(&["UID:same'", "SUMMARY:Marked"]));
        let source = ics(&lines);
        let list = parse(&source, "many.ics").unwrap();
        let keys: BTreeSet<&str> = list.tasks.iter().map(|t| t.key.as_str()).collect();
        assert_eq!(keys.len(), 20_002);
        // The keys a search from the start gives.
        let marked: Vec<usize> = list
            .tasks
            .iter()
            .take(4)
            .map(|t| t.key.len() - "same".len())
            .collect();
        assert_eq!(marked, [2, 0, 1, 3]);
        assert_eq!(list.tasks.last().unwrap().key.len(), "same".len() + 20_001);
    }
}
