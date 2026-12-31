//! Google Keep notes as Google Takeout writes them (takeout.google.com, Keep only): one JSON file
//! per note, the pictures as files beside them. Pure: what a file holds as notes ([`read`]), and
//! what of it can't come in and why ([`Left`]). [`crate::repo::keep`] brings the result in.
//!
//! Google documents no format, so every field is read only if it has the expected type, and an
//! unknown one says nothing. The files are untrusted: nothing here trusts a size, a name or a
//! number in them, and a name is only ever compared with the names the shell sent, never opened.
//!
//! The zip is the shell's to unpack (the kernel does no IO). It sends each `.json` entry that
//! looks like a note ([`is_note_text`]) as a file named by its place in the zip, and every other
//! entry's name and size. An entry over [`MAX_NOTE_FILE`], or past [`MAX_FILES`] of text in all,
//! isn't unpacked: it is sent as a name too, and counted here as too long; one that can't be
//! unpacked is as well, and counted as broken.

use std::collections::btree_map::Entry;
use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest as _, Sha256};

use crate::file_types::type_by_name;
use crate::quickadd::text::{is_space, trim};
use crate::tags::{MAX_TAGS, clean_tag_name, first_units, tag_key};

/// The largest note file that is read, in bytes: Keep's longest notes are far below it.
pub const MAX_NOTE_FILE: usize = 2 * 1024 * 1024;

/// The most text of note files that is read in all, in bytes.
pub const MAX_FILES: usize = 64 * 1024 * 1024;

/// The most a note may hold, in bytes as stored: below a record's limit
/// ([`ensydo_types::protocol::MAX_PAYLOAD_BYTES`]) with room for what is added to it later.
const MAX_NOTE: usize = 400_000;

/// What a checklist line takes beside its text, in bytes as stored: its ID, order and time.
const LINE_BYTES: usize = 160;

/// The longest title that stays one, in UTF-16 units; the first line of a note without a title
/// is cut to it.
const MAX_TITLE: usize = 200;

/// The most links Keep attached to one note that are read: it makes a few.
const MAX_LINKS: usize = 200;

/// How many notes can have the same file of the zip. Keep writes each its own; without an end, a
/// small zip could fill a device with one big file on thousands of notes.
const SAME_FILE: u32 = 10;

/// How many digits say which file of a note one is.
pub const FILE_DIGITS: usize = 12;

/// Times from 2100 on are no note's, in microseconds.
const TOO_LATE: u64 = 4_102_444_800_000_000;

/// How many notes a row of what was left out names.
const NAMES: usize = 3;

/// A note file: its place in the zip (or its name) and its text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeepFile {
    /// `Takeout/Keep/Shopping.json`
    pub name: String,
    /// What is in it.
    pub text: String,
}

/// Another file of the zip: a picture, a recording, or a note file that wasn't unpacked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeepEntry {
    /// Its place in the zip.
    pub name: String,
    /// Its size in bytes, as far as the zip says.
    #[serde(default)]
    pub size: Option<u64>,
}

/// The words the import writes, in the user's language.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeepWords {
    /// The list the notes go into ("Google Keep").
    pub list: String,
    /// The archived list for the archived ones ("Google Keep archive").
    pub archive: String,
    /// The title of a note with only pictures ("Picture").
    pub picture: String,
}

/// What the shell read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeepInput {
    /// The note files.
    pub files: Vec<KeepFile>,
    /// Every other file of the zip.
    #[serde(default)]
    pub entries: Vec<KeepEntry>,
    /// The words to write.
    pub words: KeepWords,
    /// The largest file that can be attached, in bytes; none when files can't be kept here (no
    /// server, or one without files).
    #[serde(default)]
    pub max_file_bytes: Option<u64>,
}

/// Why something didn't come in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LeftWhy {
    /// Notes in Keep's trash.
    Trashed,
    /// Notes with nothing in them.
    Empty,
    /// The same note again: a zip picked twice, or two notes nothing tells apart.
    Twice,
    /// Files that can't be read.
    Broken,
    /// Notes too long for one note here.
    TooLong,
    /// Pictures and files that can't be kept without a server that keeps files.
    FilesOff,
    /// Pictures and files that aren't in the zip.
    FileMissing,
    /// Pictures and files over the server's limit.
    FileTooBig,
    /// Notes with more labels than a note has tags.
    Labels,
    /// Notes with a colour.
    Colours,
    /// Notes with bold, headings and the like: their text comes in plain.
    Formatting,
    /// Notes shared with others: they come in for this user only.
    People,
    /// Notes with a reminder, whose time Google leaves out.
    Reminders,
}

/// What was left out for one reason.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Left {
    /// The reason.
    pub why: LeftWhy,
    /// How many notes, or how many files for the reasons about files.
    pub count: u32,
    /// The first few by name.
    pub names: Vec<String>,
}

/// What a file holds, for the preview.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeepPreview {
    /// Notes with text, archived ones too.
    pub notes: u32,
    /// Notes that are a checklist, archived ones too.
    pub checklists: u32,
    /// How many of both are archived.
    pub archived: u32,
    /// How many of both are pinned.
    pub pinned: u32,
    /// The labels on them, each once.
    pub labels: u32,
    /// The pictures on them.
    pub pictures: u32,
    /// Recordings and other files on them.
    pub files: u32,
    /// What doesn't come in, and why.
    pub left: Vec<Left>,
}

/// A line of a checklist.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeepLine {
    /// What it says.
    pub text: String,
    /// Whether it is ticked.
    pub done: bool,
}

/// A file on a note.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeepPicture {
    /// How many of the note's files are before it, the ones that can't come in too: their order.
    pub place: usize,
    /// Which file it is, as digits ([`FILE_DIGITS`] of them) made of the path the note has for it:
    /// the same in every export, whatever was added to the note or taken off it in between.
    pub file: String,
    /// Its place in the zip, as the shell sent it.
    pub entry: String,
    /// The name it gets.
    pub name: String,
    /// Its MIME type.
    pub kind: String,
}

/// A note as it comes in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeepNote {
    /// Says which note of Keep's it is, the same in every export (`importedFrom`).
    pub key: String,
    /// Its title, never empty.
    pub title: String,
    /// Its text, with the links Keep attached.
    pub body: String,
    /// Its checklist, if it is one.
    pub lines: Vec<KeepLine>,
    /// Its labels.
    pub tags: Vec<String>,
    /// Pinned to the top.
    pub pinned: bool,
    /// In Keep's archive.
    pub archived: bool,
    /// When it was made, in ms; 0 when the file doesn't say.
    pub created: u64,
    /// When it was last changed, in ms; 0 when the file doesn't say.
    pub edited: u64,
    /// The files on it that can come in.
    pub pictures: Vec<KeepPicture>,
    /// What tells it from another note of the same moment: a digest of its content and its files.
    content: String,
}

/// What a file holds.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct KeepRead {
    /// Its notes, the last changed first.
    pub notes: Vec<KeepNote>,
    /// What stays out.
    pub left: Vec<Left>,
}

/// Whether a `.json` file may be a note of Keep's: a Takeout zip can hold other products' too.
#[must_use]
pub fn is_note_text(text: &str) -> bool {
    ["TimestampUsec\"", "\"isTrashed\"", "\"listContent\""]
        .iter()
        .any(|field| text.contains(field))
}

/// What stays out, by reason.
#[derive(Default)]
struct Tally(BTreeMap<LeftWhy, Left>);

impl Tally {
    fn add(&mut self, why: LeftWhy, name: &str) {
        let left = self.0.entry(why).or_insert_with(|| Left {
            why,
            count: 0,
            names: Vec::new(),
        });
        left.count = left.count.saturating_add(1);
        if left.names.len() < NAMES && !name.is_empty() && !left.names.iter().any(|n| n == name) {
            left.names.push(name.to_owned());
        }
    }
}

/// The zip's other files, by place and by bare name.
struct Entries<'a> {
    by_place: BTreeMap<&'a str, &'a KeepEntry>,
    by_name: BTreeMap<&'a str, &'a KeepEntry>,
}

impl<'a> Entries<'a> {
    fn of(entries: &'a [KeepEntry]) -> Self {
        let mut by_name = BTreeMap::new();
        for e in entries {
            by_name.entry(base_name(&e.name)).or_insert(e);
        }
        Self {
            by_place: entries.iter().map(|e| (e.name.as_str(), e)).collect(),
            by_name,
        }
    }

    /// The file a note in `dir` calls `path`: beside it, else anywhere by its bare name (a big
    /// export is split into several zips). Keep writes `.jpg` for some it names `.jpeg`, and the
    /// other way round.
    fn find(&self, dir: &str, path: &str) -> Option<&'a KeepEntry> {
        let other = path
            .strip_suffix(".jpeg")
            .map(|p| format!("{p}.jpg"))
            .or_else(|| path.strip_suffix(".jpg").map(|p| format!("{p}.jpeg")));
        [Some(path.to_owned()), other]
            .into_iter()
            .flatten()
            .find_map(|p| {
                let place = format!("{dir}{p}");
                self.by_place
                    .get(place.as_str())
                    .or_else(|| self.by_name.get(base_name(&p)))
                    .copied()
            })
    }
}

/// A path's last part.
fn base_name(path: &str) -> &str {
    path.rsplit(['/', '\\']).next().unwrap_or(path)
}

/// The folder a file is in, with its `/`; empty at the top.
fn folder(path: &str) -> &str {
    let at = path.len() - base_name(path).len();
    path.get(..at).unwrap_or("")
}

/// A file's name without its folder and ending.
fn stem(path: &str) -> String {
    let base = base_name(path);
    let stem = base.rsplit_once('.').map_or(base, |(stem, _)| stem);
    one_line(stem, MAX_TITLE)
}

/// Text without the control characters no editor writes; lines end in `\n`.
fn clean(s: &str) -> String {
    s.replace("\r\n", "\n")
        .chars()
        .map(|c| if c == '\r' { '\n' } else { c })
        .filter(|&c| c == '\n' || c == '\t' || !c.is_control())
        .collect()
}

/// Text as one line of at most `max` UTF-16 units.
fn one_line(s: &str, max: usize) -> String {
    // No more is read than can matter: a title can be megabytes of spaces.
    let words: Vec<&str> = s
        .split(|c: char| is_space(c) || c.is_control())
        .filter(|w| !w.is_empty())
        .take(max)
        .collect();
    trim(&first_units(&words.join(" "), max)).to_owned()
}

fn text_of<'a>(o: &'a Map<String, Value>, key: &str) -> &'a str {
    o.get(key).and_then(Value::as_str).unwrap_or("")
}

fn is_on(o: &Map<String, Value>, key: &str) -> bool {
    o.get(key) == Some(&Value::Bool(true))
}

/// The objects in a field's array.
fn objects<'a>(
    o: &'a Map<String, Value>,
    key: &str,
) -> impl Iterator<Item = &'a Map<String, Value>> {
    o.get(key)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
}

/// A time in microseconds, as a number or as digits; none for one that isn't after 1970, or is far
/// in the future.
fn micros(o: &Map<String, Value>, key: &str) -> Option<u64> {
    let v = o.get(key)?;
    v.as_u64()
        .or_else(|| v.as_str()?.parse().ok())
        .filter(|n| (1..TOO_LATE).contains(n))
}

/// Whether Keep's HTML of a text has more than the plain text: bold, italic, struck or
/// underlined text, headings.
fn is_formatted(html: &str) -> bool {
    const MARKS: [&str; 14] = [
        "font-weight:700",
        "font-weight:bold",
        "font-style:italic",
        "line-through",
        "text-decoration:underline",
        "<b>",
        "<strong",
        "<i>",
        "<em",
        "<u>",
        "<s>",
        "<h1",
        "<h2",
        "<h3",
    ];
    let html: String = html
        .chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| c.to_ascii_lowercase())
        .collect();
    MARKS.iter().any(|m| html.contains(m))
}

/// The links Keep attached to a note, as Markdown lines; one that the text already has isn't
/// repeated.
fn link_lines(note: &Map<String, Value>, text: &str) -> Vec<String> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for a in objects(note, "annotations").take(MAX_LINKS) {
        let url = trim(text_of(a, "url"));
        let web = ["http://", "https://"].iter().any(|scheme| {
            url.get(..scheme.len())
                .is_some_and(|s| s.eq_ignore_ascii_case(scheme))
        });
        if !web || url.chars().any(char::is_control) || text.contains(url) || !seen.insert(url) {
            continue;
        }
        let title = one_line(text_of(a, "title"), MAX_TITLE);
        let title = if title.is_empty() { url } else { &title };
        let mut line = String::from("[");
        for c in title.chars() {
            if matches!(c, '[' | ']' | '\\') {
                line.push('\\');
            }
            line.push(c);
        }
        line.push_str("](");
        for c in url.chars() {
            // What would end the address in Markdown, percent-encoded.
            if is_space(c) || matches!(c, '(' | ')' | '<' | '>' | '\\') {
                for b in c.encode_utf8(&mut [0; 4]).bytes() {
                    line.push_str(&format!("%{b:02X}"));
                }
            } else {
                line.push(c);
            }
        }
        line.push(')');
        out.push(line);
    }
    out
}

/// A note's title and the rest of its text: without a title of its own, the first line is it (cut
/// to fit, and then the text stays whole).
fn titled(own: &str, text: &str) -> (String, String) {
    let whole = one_line(own, usize::MAX);
    let title = one_line(own, MAX_TITLE);
    if !title.is_empty() {
        let body = if title == whole {
            text.to_owned()
        } else {
            // A title that long is text.
            join(&[&whole, text], "\n\n")
        };
        return (title, body);
    }
    let first = text.split('\n').next().unwrap_or("");
    let title = one_line(first, MAX_TITLE);
    if title == trim(first) {
        let rest = text.get(first.len()..).unwrap_or("");
        (title, trim(rest).to_owned())
    } else {
        (title, text.to_owned())
    }
}

fn join(parts: &[&str], with: &str) -> String {
    let parts: Vec<&str> = parts.iter().copied().filter(|p| !p.is_empty()).collect();
    parts.join(with)
}

/// The title of a checklist without one: its first lines.
fn title_of_lines(lines: &[KeepLine]) -> String {
    let first: Vec<&str> = lines.iter().take(3).map(|l| l.text.as_str()).collect();
    one_line(&first.join(", "), 80)
}

/// A string's length in stored JSON.
fn stored_len(s: &str) -> usize {
    s.chars()
        .map(|c| match c {
            '"' | '\\' | '\n' | '\t' => 2,
            _ => c.len_utf8(),
        })
        .sum()
}

/// What makes a note itself when its file has no time: its content, and the `paths` of its files.
fn digest(title: &str, body: &str, lines: &[KeepLine], paths: &BTreeSet<&str>) -> String {
    let mut h = Sha256::new();
    let count = lines.len().to_string();
    for part in [title, body, &count]
        .into_iter()
        .chain(lines.iter().map(|l| l.text.as_str()))
        .chain(paths.iter().copied())
    {
        h.update(part.len().to_string());
        h.update(":");
        h.update(part);
    }
    h.finalize()
        .iter()
        .take(8)
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Which file `path` is, as [`FILE_DIGITS`] digits.
fn file_digits(path: &str) -> String {
    let n = Sha256::digest(path)
        .iter()
        .take(7)
        .fold(0_u64, |n, b| n << 8 | u64::from(*b));
    format!("{:0FILE_DIGITS$}", n % 10_u64.pow(12))
}

/// One note file, read.
struct Reader<'a> {
    entries: Entries<'a>,
    max_file: Option<u64>,
    picture: &'a str,
    left: Tally,
    /// How many notes have each file.
    used: BTreeMap<&'a str, u32>,
}

impl<'a> Reader<'a> {
    /// The note in a file; none (and why) when it stays out.
    fn note(&mut self, file: &KeepFile) -> Option<KeepNote> {
        let name = stem(&file.name);
        if file.text.len() > MAX_NOTE_FILE {
            self.left.add(LeftWhy::TooLong, &name);
            return None;
        }
        let text = file.text.strip_prefix('\u{FEFF}').unwrap_or(&file.text);
        let Ok(Value::Object(o)) = serde_json::from_str::<Value>(text) else {
            self.left.add(LeftWhy::Broken, &name);
            return None;
        };
        let text = clean(text_of(&o, "textContent"));
        let text = trim(&text);
        let lines: Vec<KeepLine> = objects(&o, "listContent")
            .map(|l| KeepLine {
                text: one_line(text_of(l, "text"), usize::MAX),
                done: is_on(l, "isChecked"),
            })
            .filter(|l| !l.text.is_empty())
            .collect();
        if text.len() > MAX_NOTE {
            self.left.add(LeftWhy::TooLong, &name);
            return None;
        }
        let links = link_lines(&o, text);
        let own = text_of(&o, "title");
        let (mut title, body) = if one_line(own, 1).is_empty() && !lines.is_empty() {
            (title_of_lines(&lines), text.to_owned())
        } else {
            titled(own, text)
        };
        if title.is_empty()
            && let Some(first) = objects(&o, "annotations").next()
            && !links.is_empty()
        {
            title = one_line(text_of(first, "title"), MAX_TITLE);
            if title.is_empty() {
                title = one_line(text_of(first, "url"), MAX_TITLE);
            }
        }
        let has_files = objects(&o, "attachments").any(|a| !text_of(a, "filePath").is_empty());
        let only_files = title.is_empty() && has_files;
        if only_files {
            self.picture.clone_into(&mut title);
        }
        let shown = if title.is_empty() { &name } else { &title };
        let shown = one_line(shown, 80);
        if is_on(&o, "isTrashed") {
            self.left.add(LeftWhy::Trashed, &shown);
            return None;
        }
        if title.is_empty() {
            self.left.add(LeftWhy::Empty, &shown);
            return None;
        }
        let links = links.join("\n");
        let body = join(&[&body, &links], "\n\n");
        let size = lines
            .iter()
            .map(|l| stored_len(&l.text) + LINE_BYTES)
            .sum::<usize>()
            + stored_len(&title)
            + stored_len(&body);
        if size > MAX_NOTE {
            self.left.add(LeftWhy::TooLong, &shown);
            return None;
        }
        let pictures = self.pictures(&o, folder(&file.name), &shown);
        if only_files && pictures.is_empty() {
            // Nothing of it can come in, as the rows about its files say.
            return None;
        }
        self.aside(&o, &shown);
        let paths = objects(&o, "attachments")
            .map(|a| text_of(a, "filePath"))
            .filter(|p| !p.is_empty())
            .collect();
        let content = digest(&title, &body, &lines, &paths);
        let created = micros(&o, "createdTimestampUsec");
        let edited = micros(&o, "userEditedTimestampUsec");
        Some(KeepNote {
            key: created.map_or_else(|| format!("keep:#{content}"), |at| format!("keep:{at}")),
            content,
            tags: self.tags(&o, &shown),
            pictures,
            pinned: is_on(&o, "isPinned"),
            archived: is_on(&o, "isArchived"),
            created: created.or(edited).unwrap_or(0) / 1000,
            edited: edited.or(created).unwrap_or(0) / 1000,
            title,
            body,
            lines,
        })
    }

    /// What of a note that comes in stays behind.
    fn aside(&mut self, o: &Map<String, Value>, shown: &str) {
        let colour = text_of(o, "color");
        if !colour.is_empty() && colour != "DEFAULT" {
            self.left.add(LeftWhy::Colours, shown);
        }
        if is_formatted(text_of(o, "textContentHtml"))
            || objects(o, "listContent").any(|l| is_formatted(text_of(l, "textHtml")))
        {
            self.left.add(LeftWhy::Formatting, shown);
        }
        if objects(o, "sharees").any(|s| !is_on(s, "isOwner")) {
            self.left.add(LeftWhy::People, shown);
        }
        if objects(o, "tasks").next().is_some() {
            self.left.add(LeftWhy::Reminders, shown);
        }
    }

    fn tags(&mut self, o: &Map<String, Value>, shown: &str) -> Vec<String> {
        let mut seen = BTreeSet::new();
        let mut tags = Vec::new();
        for label in objects(o, "labels") {
            let tag = clean_tag_name(&one_line(text_of(label, "name"), MAX_TITLE));
            if tag.is_empty() || !seen.insert(tag_key(&tag)) {
                continue;
            }
            if tags.len() == MAX_TAGS {
                self.left.add(LeftWhy::Labels, shown);
                break;
            }
            tags.push(tag);
        }
        tags
    }

    fn pictures(&mut self, o: &Map<String, Value>, dir: &str, shown: &str) -> Vec<KeepPicture> {
        let mut seen = BTreeSet::new();
        let mut taken: BTreeSet<&'a str> = BTreeSet::new();
        let mut out = Vec::new();
        for a in objects(o, "attachments") {
            let path = text_of(a, "filePath");
            let place = seen.len();
            if path.is_empty() || !seen.insert(path) {
                continue;
            }
            let Some(max) = self.max_file else {
                self.left.add(LeftWhy::FilesOff, shown);
                continue;
            };
            let Some(entry) = self.entries.find(dir, path) else {
                self.left.add(LeftWhy::FileMissing, shown);
                continue;
            };
            if entry.size.is_some_and(|size| size > max) {
                self.left.add(LeftWhy::FileTooBig, shown);
                continue;
            }
            // The same file under another path.
            if !taken.insert(&entry.name) {
                continue;
            }
            let used = self.used.entry(&entry.name).or_default();
            if *used == SAME_FILE {
                self.left.add(LeftWhy::FileMissing, shown);
                continue;
            }
            *used += 1;
            let name = one_line(base_name(&entry.name), MAX_TITLE);
            // The name's ending says the type; the file's own word only where it is a medium.
            let kind = match type_by_name(&name) {
                "" => Some(text_of(a, "mimetype"))
                    .filter(|t| t.len() < 64 && is_medium(t))
                    .unwrap_or(""),
                known => known,
            };
            out.push(KeepPicture {
                place,
                file: file_digits(path),
                entry: entry.name.clone(),
                kind: kind.to_owned(),
                name,
            });
        }
        out
    }
}

/// `image/…`, `audio/…` or `video/…`, of plain characters.
fn is_medium(kind: &str) -> bool {
    ["image/", "audio/", "video/"]
        .iter()
        .any(|m| kind.starts_with(m))
        && kind
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"/.+-".contains(&b))
}

/// The notes in what the shell read; none when it holds nothing of Keep's.
#[must_use]
pub fn read(input: &KeepInput) -> Option<KeepRead> {
    let mut reader = Reader {
        entries: Entries::of(&input.entries),
        max_file: input.max_file_bytes,
        picture: &input.words.picture,
        left: Tally::default(),
        used: BTreeMap::new(),
    };
    let mut notes: Vec<KeepNote> = Vec::new();
    let mut folders = BTreeSet::new();
    let mut total = 0_usize;
    for file in input.files.iter().filter(|f| is_note_text(&f.text)) {
        folders.insert(folder(&file.name));
        total = total.saturating_add(file.text.len());
        if total > MAX_FILES {
            reader.left.add(LeftWhy::TooLong, &stem(&file.name));
            continue;
        }
        notes.extend(reader.note(file));
    }
    // Note files the shell didn't unpack: only where there are notes.
    for e in &input.entries {
        let json = e.name.get(e.name.len().saturating_sub(5)..);
        if json.is_some_and(|end| end.eq_ignore_ascii_case(".json"))
            && folders.contains(folder(&e.name))
        {
            // One that fits wasn't unpacked because it can't be (broken, encrypted).
            let fits = e.size.is_some_and(|n| n <= MAX_NOTE_FILE as u64)
                && total < MAX_FILES - MAX_NOTE_FILE;
            let why = if fits {
                LeftWhy::Broken
            } else {
                LeftWhy::TooLong
            };
            reader.left.add(why, &stem(&e.name));
        }
    }
    let notes = each_once(notes, &mut reader.left);
    let left: Vec<Left> = reader.left.0.into_values().collect();
    if notes.is_empty() && left.is_empty() {
        return None;
    }
    Some(KeepRead { notes, left })
}

/// The notes, the last changed first, each with a key of its own. Two notes can say they were
/// made at the same moment: the same note twice (a zip picked twice) stays one, and `left` counts
/// the others of it; different ones get their content into the key.
fn each_once(notes: Vec<KeepNote>, left: &mut Tally) -> Vec<KeepNote> {
    // By content within a key: the same order whatever order the files came in.
    let mut by_key: BTreeMap<String, BTreeMap<String, KeepNote>> = BTreeMap::new();
    for note in notes {
        match by_key
            .entry(note.key.clone())
            .or_default()
            .entry(note.content.clone())
        {
            Entry::Occupied(_) => left.add(LeftWhy::Twice, &one_line(&note.title, 80)),
            Entry::Vacant(free) => {
                free.insert(note);
            }
        }
    }
    let mut out: Vec<KeepNote> = Vec::new();
    for same in by_key.into_values() {
        for (i, (content, mut note)) in same.into_iter().enumerate() {
            if i > 0 {
                note.key = format!("{}:{content}", note.key);
            }
            out.push(note);
        }
    }
    out.sort_by(|a, b| b.edited.cmp(&a.edited).then_with(|| a.key.cmp(&b.key)));
    out
}

/// What the shell read, counted for the preview; none when it holds nothing of Keep's.
#[must_use]
pub fn preview(input: &KeepInput) -> Option<KeepPreview> {
    let KeepRead { notes, left } = read(input)?;
    let count = |n: usize| u32::try_from(n).unwrap_or(u32::MAX);
    let with = |f: fn(&KeepNote) -> bool| count(notes.iter().filter(|n| f(n)).count());
    let labels: BTreeSet<String> = notes
        .iter()
        .flat_map(|n| n.tags.iter().map(|t| tag_key(t)))
        .collect();
    let all = notes.iter().map(|n| n.pictures.len()).sum();
    let pictures = notes
        .iter()
        .flat_map(|n| &n.pictures)
        .filter(|p| p.kind.starts_with("image/"))
        .count();
    Some(KeepPreview {
        notes: with(|n| n.lines.is_empty()),
        checklists: with(|n| !n.lines.is_empty()),
        archived: with(|n| n.archived),
        pinned: with(|n| n.pinned),
        labels: count(labels.len()),
        pictures: count(pictures),
        files: count(all) - count(pictures),
        left,
    })
}
