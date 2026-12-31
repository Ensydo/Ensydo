//! Ask's question and its answer (the web's `lib/ai/ask.ts` and `ask-context.ts`): a question
//! about the person's tasks goes to the model with a few hundred of them at most (the ones its
//! words find first, then what's due, then the rest), and comes back as text, the tasks it's
//! about, tasks to make and changes to existing ones, which are written only once the person
//! picked them ([`super::Event::Make`], [`super::Event::Change`]).
//!
//! Tasks and lists go as short refs (`t1`, `l1`): a ref the model makes up matches nothing.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::dates::add_days;
use ensydo_kernel::habits::weekday_of;
use ensydo_kernel::tags::{clean_tag_name, tag_key};
use ensydo_kernel::tasks::{Obj, SearchText, search_tasks_in, search_text};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::changes::{Due, Lists, Proposed, TaskChange};
use super::request::{Exchange, Prompt};
use super::steps::{cut, one_line, text};
use crate::features::account::Sensitive;
use crate::screens::Cx;
use crate::screens::members::person_known;
use crate::screens::quick_add::readable;
use crate::screens::row::list_name;

/// The most tasks sent (`MAX_TASKS`).
pub const MAX_TASKS: usize = 300;
/// Descriptions and checklists go only with the first this many, the question's own.
const DETAILED: usize = 20;
const BODY_CHARS: usize = 600;
const TITLE_CHARS: usize = 200;
/// The most characters of a task to make's title.
const MADE_CHARS: usize = 500;
/// The most changes read of an answer; past [`super::changes::MAX_CHANGES`] they're only counted.
const MAX_READ: usize = 200;
/// Done tasks go along for this many days.
const DONE_DAYS: f64 = 14.0;
/// A question's words shorter than this find nothing on their own.
const WORD_CHARS: usize = 4;
/// So many of its words are searched for, each finding at most [`EACH_FINDS`] tasks.
const MAX_WORDS: usize = 40;
const EACH_FINDS: usize = 50;
const WEEKDAYS: [&str; 7] = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
];

/// A list a task is in, or goes into.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InList {
    /// Its id.
    pub id: String,
    /// Its name.
    pub name: Sensitive,
    /// Others see what's in it: said with a suggested task before it's picked, as the answer may
    /// be led by what others wrote in a shared list.
    #[serde(default)]
    pub shared: bool,
}

/// A task the answer is about.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AboutTask {
    /// Its id.
    pub id: String,
    /// Its title.
    pub title: Sensitive,
    /// Its list's name.
    pub list: Sensitive,
}

/// A task the model suggests making (`MadeTask`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MadeTask {
    /// Its title, taken as it's written: no date or tag is read from it.
    pub title: Sensitive,
    /// The list it goes in; none: the Inbox.
    #[serde(default)]
    pub list: Option<InList>,
    /// Its start date, `YYYY-MM-DD`.
    #[serde(default)]
    pub date: Option<String>,
    /// Its description.
    #[serde(default)]
    pub note: Option<Sensitive>,
}

/// The schema of the answer (`ANSWER_SCHEMA`).
pub(super) fn schema() -> Value {
    let or_null =
        |description: &str| json!({"type": ["string", "null"], "description": description});
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["answer", "tasks", "make", "change"],
        "properties": {
            "answer": {
                "type": "string",
                "description": "The answer, short, in plain text (no Markdown), in the language \
                    of the question",
            },
            "tasks": {
                "type": "array",
                "description": "Refs (t1, t2, …) of the tasks the answer is about, most relevant \
                    first",
                "items": {"type": "string"},
            },
            "make": {
                "type": "array",
                "description": "Tasks to suggest making, only when the person asks for tasks to \
                    be made or planned; else empty",
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["title", "list", "date", "note"],
                    "properties": {
                        "title": {"type": "string"},
                        "list": or_null("Ref (l1, l2, …) of the list it goes in, or null for the \
                            Inbox"),
                        "date": or_null("Start date YYYY-MM-DD, or null"),
                        "note": or_null("A short description, or null"),
                    },
                },
            },
            "change": {
                "type": "array",
                "description": "Changes to existing tasks, only when the person asks to change, \
                    move, reschedule, tag or complete tasks; else empty. One entry per task; null \
                    or [] leaves a field as it is",
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["task", "title", "start", "deadline", "priority", "addTags",
                        "removeTags", "list", "done"],
                    "properties": {
                        "task": {"type": "string", "description": "Ref of the task (t1, t2, …)"},
                        "title": or_null("A new title, or null"),
                        "start": or_null("New start date YYYY-MM-DD (or YYYY-MM-DD HH:MM), \
                            \"none\" to clear, or null"),
                        "deadline": or_null("New deadline YYYY-MM-DD (or YYYY-MM-DD HH:MM), \
                            \"none\" to clear, or null"),
                        "priority": {
                            "type": ["string", "null"],
                            "enum": ["none", "low", "medium", "high", null],
                        },
                        "addTags": {
                            "type": "array",
                            "description": "Tags to add, no #",
                            "items": {"type": "string"},
                        },
                        "removeTags": {"type": "array", "items": {"type": "string"}},
                        "list": or_null("Ref (l1, …) of a list to move it to, or null"),
                        "done": {
                            "type": ["boolean", "null"],
                            "description": "true to check it off, else null",
                        },
                    },
                },
            },
        },
    })
}

/// What the refs of a request stand for, to read its answer back.
#[derive(Default)]
pub(super) struct Refs {
    tasks: BTreeMap<String, AboutTask>,
    lists: BTreeMap<String, InList>,
}

impl Refs {
    /// Marks the lists that `shared` says others see too: read once the answer is in, as one may
    /// have been shared while the model was thinking.
    pub(super) fn mark(&mut self, shared: impl Fn(&str) -> bool) {
        for list in self.lists.values_mut() {
            list.shared = shared(&list.id);
        }
    }
}

/// A question as it's asked.
pub(super) struct Asked {
    /// What goes to the model.
    pub prompt: Prompt,
    /// The lists named in it, with their names.
    pub lists: Vec<(String, String)>,
    /// They, as the changes' rules need them.
    pub known: Lists,
    /// Its refs.
    pub refs: Refs,
}

/// The tasks `question`'s words find, most words first (`byWords`): search needs every word and a
/// question has many, so each is searched on its own.
fn by_words(tasks: &[&Obj], question: &str) -> Vec<usize> {
    let lower = question.to_lowercase();
    let mut seen = BTreeSet::new();
    let words: Vec<&str> = lower
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.chars().count() >= WORD_CHARS && seen.insert(*w))
        .take(MAX_WORDS)
        .collect();
    if words.is_empty() {
        return Vec::new();
    }
    let texts: Vec<SearchText> = tasks.iter().map(|t| search_text(t)).collect();
    let texts: Vec<&SearchText> = texts.iter().collect();
    // By task: how many of the words found it, and as the how manieth it was found first.
    let mut found: BTreeMap<usize, (usize, usize)> = BTreeMap::new();
    for word in words {
        for i in search_tasks_in(tasks, &texts, word)
            .0
            .into_iter()
            .take(EACH_FINDS)
        {
            let place = found.len();
            found.entry(i).or_insert((0, place)).0 += 1;
        }
    }
    let mut found: Vec<(usize, (usize, usize))> = found.into_iter().collect();
    found.sort_by(|(_, a), (_, b)| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
    found.into_iter().map(|(i, _)| i).collect()
}

fn date_of<'a>(t: &'a Obj, key: &str) -> Option<&'a str> {
    t.get(key)?.get("date")?.as_str()
}

/// The earlier of its start and deadline.
fn when(t: &Obj) -> Option<&str> {
    let (start, deadline) = (date_of(t, "start"), date_of(t, "deadline"));
    match (start, deadline) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (a, b) => a.or(b),
    }
}

/// The tasks of `lists` that go along, best first (`askContext`): what the question finds, open
/// ones by when they're due, the other open ones by their last change, then those done lately.
fn chosen<'v>(view: &'v ViewData, lists: &[String], question: &str, today: &str) -> Vec<&'v Obj> {
    let since = add_days(today, -DONE_DAYS);
    let of = |open: bool| {
        lists
            .iter()
            .filter_map(|id| view.all_lists.get(id))
            .flat_map(move |l| if open { &l.open } else { &l.done })
            .filter_map(|id| view.tasks.get(id))
    };
    let mut open: Vec<&Obj> = of(true).collect();
    let mut done: Vec<&Obj> = of(false)
        .filter(|t| text(t, "completedAt") >= since.as_str())
        .collect();
    done.sort_by(|a, b| text(b, "completedAt").cmp(text(a, "completedAt")));
    let all: Vec<&Obj> = open.iter().chain(&done).copied().collect();
    let found = by_words(&all, question);
    let mut dated: Vec<&Obj> = open.iter().copied().filter(|t| when(t).is_some()).collect();
    dated.sort_by_key(|t| when(t));
    open.sort_by(|a, b| text(b, "touched").cmp(text(a, "touched")));
    let mut seen = BTreeSet::new();
    found
        .into_iter()
        .filter_map(|i| all.get(i).copied())
        .chain(dated)
        .chain(open)
        .chain(done)
        .filter(|t| seen.insert(text(t, "id")))
        .collect()
}

fn due(t: &Obj, key: &str) -> Option<String> {
    let date = date_of(t, key)?;
    let time = t.get(key)?.get("time").and_then(Value::as_str);
    Some(time.map_or_else(|| date.to_owned(), |time| format!("{date} {time}")))
}

/// A task as the model reads it; its description and checklist only when `detailed`.
fn task_lines(name: &str, list: &str, t: &Obj, detailed: bool) -> String {
    let title = one_line(&cut(text(t, "title"), TITLE_CHARS));
    let title = if title.is_empty() {
        "(untitled)"
    } else {
        &title
    };
    let mut parts = vec![format!("{name}: {title}"), format!("list {list}")];
    if text(t, "kind") == "note" {
        parts.push("note".into());
    }
    if let Some(day) = text(t, "completedAt").get(..10) {
        parts.push(format!("done {day}"));
    }
    if let Some(start) = due(t, "start") {
        parts.push(format!("starts {start}"));
    }
    if let Some(deadline) = due(t, "deadline") {
        parts.push(format!("deadline {deadline}"));
    }
    let priority = t.get("priority").and_then(Value::as_f64);
    if let Some((_, word)) = [(1.0, "low"), (2.0, "medium"), (3.0, "high")]
        .into_iter()
        .find(|(p, _)| priority == Some(*p))
    {
        parts.push(format!("priority {word}"));
    }
    let strings = |key: &str, field: Option<&str>| -> Vec<String> {
        t.get(key)
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|v| field.map_or(Some(v), |f| v.get(f))?.as_str())
            .map(str::to_owned)
            .collect()
    };
    let tags = strings("tags", None);
    if !tags.is_empty() {
        let tags: Vec<String> = tags.iter().map(|t| format!("#{t}")).collect();
        parts.push(format!("tags {}", tags.join(" ")));
    }
    let mut lines = parts.join(" · ");
    if detailed {
        let body = text(t, "body");
        if !body.trim().is_empty() {
            lines.push_str("\n  description: ");
            lines.push_str(&one_line(&cut(body, BODY_CHARS)));
        }
        let checklist: Vec<String> = strings("checklist", Some("text"))
            .iter()
            .map(|c| one_line(&cut(c, TITLE_CHARS)))
            .collect();
        if !checklist.is_empty() {
            lines.push_str("\n  checklist: ");
            lines.push_str(&checklist.join("; "));
        }
    }
    lines
}

/// The names of the others in `list`, as far as they're known here.
pub(super) fn others(view: &ViewData, cx: &Cx, list: &str) -> Vec<String> {
    cx.people
        .get(list)
        .into_iter()
        .flatten()
        .filter(|user| Some(user.as_str()) != cx.me.as_deref())
        .map(|user| one_line(&person_known(view, &cx.emails, user).0))
        .filter(|name| !name.is_empty())
        .collect()
}

/// The request for `question` after the `earlier` ones of the conversation (`askRequest`).
pub(super) fn ask(view: &ViewData, cx: &Cx, question: &str, earlier: Vec<Exchange>) -> Asked {
    let lists: Vec<(String, String)> = readable(view)
        .into_iter()
        .map(|l| (list_name(view, &l.id), l.id))
        .map(|(name, id)| (id, name))
        .collect();
    let mut refs = Refs::default();
    let mut ref_of: BTreeMap<&str, String> = BTreeMap::new();
    let mut list_lines = Vec::new();
    for (n, (id, name)) in lists.iter().enumerate() {
        let short = format!("l{}", n + 1);
        let people = others(view, cx, id);
        let shared = if people.is_empty() {
            String::new()
        } else {
            format!(" (shared with {})", people.join(", "))
        };
        list_lines.push(format!(
            "{short}: {}{shared}",
            one_line(&cut(name, TITLE_CHARS))
        ));
        let list = InList {
            id: id.clone(),
            name: name.as_str().into(),
            shared: false,
        };
        refs.lists.insert(short.clone(), list);
        ref_of.insert(id, short);
    }
    let ids: Vec<String> = lists.iter().map(|(id, _)| id.clone()).collect();
    let tasks = chosen(view, &ids, question, &cx.today);
    let mut task_list = Vec::new();
    for (n, t) in tasks.iter().take(MAX_TASKS).enumerate() {
        let short = format!("t{}", n + 1);
        let list = text(t, "listId");
        let list_ref = ref_of.get(list).map_or("?", String::as_str);
        task_list.push(task_lines(&short, list_ref, t, n < DETAILED));
        let about = AboutTask {
            id: text(t, "id").to_owned(),
            title: text(t, "title").into(),
            list: list_name(view, list).into(),
        };
        refs.tasks.insert(short, about);
    }
    let or_none = |lines: Vec<String>| {
        if lines.is_empty() {
            "(none)".to_owned()
        } else {
            lines.join("\n")
        }
    };
    let language = if cx.language.language == "de" {
        "German"
    } else {
        "English"
    };
    let weekday = weekday_of(&cx.today)
        .ok()
        .and_then(|d| WEEKDAYS.get(usize::try_from(d).ok()?))
        .map_or_else(String::new, |d| format!("{d}, "));
    let which = if tasks.len() > MAX_TASKS {
        format!("the {MAX_TASKS} most relevant")
    } else {
        "all".to_owned()
    };
    let system = [
        "You help a person with their tasks in Ensydo, a task manager.".to_owned(),
        "Answer from their tasks and lists below; say so when they don’t hold the answer.".into(),
        "Refer to tasks by their ref in \"tasks\"; don’t write refs in the answer text.".into(),
        "Suggest tasks in \"make\" only when asked to make, plan or break something down; the \
         person picks which are made."
            .into(),
        "Propose changes in \"change\" only when asked to change existing tasks (dates, titles, \
         priority, tags, list, done); the person confirms them. Never more than 50. You can’t \
         delete tasks."
            .into(),
        format!("Answer in the language of the question (the app is in {language})."),
        format!("Today is {weekday}{}.", cx.today),
        String::new(),
        "Lists:".into(),
        or_none(list_lines),
        String::new(),
        format!("Tasks ({which}):"),
        or_none(task_list),
    ]
    .join("\n");
    Asked {
        prompt: Prompt {
            system: system.into(),
            earlier,
            user: question.into(),
        },
        lists,
        known: Lists::of(view, cx),
        refs,
    }
}

/// `s` as a date there is (`YYYY-MM-DD`).
fn a_day(s: &str) -> Option<String> {
    (s.len() == 10 && weekday_of(s).is_ok() && add_days(s, 0.0) == s).then(|| s.to_owned())
}

/// `YYYY-MM-DD`, maybe with a time.
fn a_due(s: &str) -> Option<Due> {
    let day = a_day(s.get(..10)?)?;
    let rest = s.get(10..)?;
    if rest.is_empty() {
        return Some(Due {
            date: day,
            time: None,
        });
    }
    let time = rest.strip_prefix([' ', 'T'])?;
    let (h, m) = time.split_once(':')?;
    let within = |n: &str, max: u8| {
        n.len() == 2
            && n.bytes().all(|b| b.is_ascii_digit())
            && n.parse::<u8>().is_ok_and(|n| n <= max)
    };
    (within(h, 23) && within(m, 59)).then(|| Due {
        date: day,
        time: Some(time.to_owned()),
    })
}

/// The changes `answer` proposes (`readChanges`), what's unknown or malformed left out.
pub(super) fn proposed(answer: &Value, refs: &Refs) -> Vec<Proposed> {
    let changes = answer.get("change").and_then(Value::as_array);
    changes
        .into_iter()
        .flatten()
        .take(MAX_READ)
        .filter_map(|c| {
            let field = |key: &str| c.get(key).and_then(Value::as_str).map(str::trim);
            let date = |key: &str| match field(key)? {
                "none" => Some(None),
                due => a_due(due).map(Some),
            };
            let tags = |key: &str| {
                let mut seen = BTreeSet::new();
                let tags = c.get(key).and_then(Value::as_array);
                tags.into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .map(clean_tag_name)
                    .filter(|t| !t.is_empty() && seen.insert(tag_key(t)))
                    .collect::<Vec<String>>()
            };
            let title = field("title").map(one_line).filter(|t| !t.is_empty());
            Some(Proposed {
                id: refs.tasks.get(field("task")?)?.id.clone(),
                title: title.map(|t| cut(&t, MADE_CHARS)),
                start: date("start"),
                deadline: date("deadline"),
                priority: field("priority").and_then(|p| {
                    let names = ["none", "low", "medium", "high"];
                    u8::try_from(names.iter().position(|n| *n == p)?).ok()
                }),
                add_tags: tags("addTags"),
                remove_tags: tags("removeTags"),
                list: field("list").and_then(|l| Some(refs.lists.get(l)?.id.clone())),
                done: c.get("done").and_then(Value::as_bool) == Some(true),
            })
        })
        .collect()
}

/// The model's answer (`readAnswer`) with the `change`s it proposes as they're shown and how many
/// tasks `more` it named, what's unknown or malformed in it left out; none when
/// nothing is left.
pub(super) fn read(
    answer: &Value,
    refs: &Refs,
    (change, more): (Vec<TaskChange>, usize),
) -> Option<super::Outcome> {
    let list = |key: &str| {
        answer
            .get(key)
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
    };
    let said = answer
        .get("answer")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let mut seen = BTreeSet::new();
    let tasks: Vec<AboutTask> = list("tasks")
        .filter_map(Value::as_str)
        .filter(|short| seen.insert(*short))
        .filter_map(|short| refs.tasks.get(short).cloned())
        .collect();
    let make: Vec<MadeTask> = list("make")
        .filter_map(|m| {
            let field = |key: &str| m.get(key).and_then(Value::as_str).map(str::trim);
            let title = one_line(field("title")?);
            (!title.is_empty()).then(|| MadeTask {
                title: cut(&title, MADE_CHARS).into(),
                list: field("list").and_then(|short| refs.lists.get(short).cloned()),
                date: field("date").and_then(a_day),
                note: field("note").filter(|n| !n.is_empty()).map(Sensitive::from),
            })
        })
        .collect();
    let empty = said.is_empty() && tasks.is_empty() && make.is_empty() && change.is_empty();
    (!empty).then(|| super::Outcome::Answer {
        text: said.into(),
        tasks,
        make,
        change,
        more,
    })
}
