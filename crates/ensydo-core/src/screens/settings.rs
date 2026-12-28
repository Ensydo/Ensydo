//! Settings (`apps/web` `components/app/settings/*`): what the user's settings record says, each
//! preference resolved as the web resolves it (`app/synced-settings.svelte.ts` `SyncedSettings`,
//! `workspace/data.svelte.ts`'s accent, tag colours and formats), and the Tags page
//! (`TagSettings.svelte`: every tag with its open tasks and its colour).
//!
//! Facts only. What lives on the device (theme, density, language, the bottom bar, sign-in,
//! backups) and the device's copies of the preferences (kept so they hold before unlocking, and
//! carried into the record once) are the shell's: `held` says which the record has.

use std::cmp::Ordering;
use std::collections::BTreeMap;

use ensydo_kernel::matching::{self, folded, units};
use ensydo_kernel::nudge::{NudgeDays, nudge_setting_of};
use ensydo_kernel::streak_reminder::streak_setting_of;
use ensydo_kernel::tags::tag_key;
use ensydo_kernel::tasks::{Obj, all_tags};
use ensydo_kernel::view::ViewData;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::arrange::fold;
use super::calendars::collate;
use super::members::auto_tag_color;
use super::task::{ReminderWord, TIMED_REMINDERS, reminder_word};

/// `appearance.ts` `DEFAULT_ACCENT`.
pub const DEFAULT_ACCENT: &str = "ensydo";

/// The synced preferences (`PREFS`), each the record's value or its fallback.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Prefs {
    /// Counts next to the lists.
    pub show_counts: bool,
    /// Progress pies next to the lists.
    pub show_progress: bool,
    /// A row swiped right: `complete`, `select`, `delete`, ...
    pub swipe_right: String,
    /// Swiped left.
    pub swipe_left: String,
    /// Notified when assigned something.
    pub notify_assigned: bool,
    /// Of comments.
    pub notify_comments: bool,
    /// Of tasks completed.
    pub notify_completed: bool,
    /// Of every change.
    pub notify_all: bool,
    /// A card when the user just changed something on another device.
    pub notify_own_devices: bool,
    /// Links get their page's title through the server.
    pub link_titles: bool,
    /// Minutes relative to a task's time; `None`: no reminder (picked).
    pub default_reminder: Option<f64>,
    /// The overdue nudge's days: `daily`, `weekdays`, `off`.
    pub overdue_nudge: String,
    /// Its time, `HH:mm`.
    pub overdue_nudge_time: String,
    /// The streak reminder: `on` or `off`.
    pub streak_reminder: String,
    /// Its time, `HH:mm`.
    pub streak_reminder_time: String,
    /// Which actions show as icons in a task's details.
    pub detail_actions: Vec<String>,
    /// One-time tips show.
    pub tips: bool,
    /// The tips shown or no longer needed, by name: when (ISO).
    pub tips_seen: Value,
    /// The showcase projects added, by the project's ID, with their filter.
    pub showcases: Value,
    /// The Get started checklist: steps done and skipped (when), and when it was hidden.
    pub started: Value,
    /// What the calendar hides: `list:<id>`, `habit:<id>`, `deadlines`.
    pub calendar_hidden: Vec<String>,
    /// Plan mode's hours per weekday, Sunday first: `{from, to}`.
    pub plan_hours: Value,
    /// What the Routines page hides: `mine`, `list:<id>`.
    pub habits_hidden: Vec<String>,
    /// The donate prompt of servers without billing.
    pub support_prompts: bool,
    /// Ask for a report when something goes wrong with diagnostics off.
    pub ask_reports: bool,
    /// Send crash reports without asking.
    pub always_reports: bool,
    /// The page colour in light.
    pub light_background: String,
    /// In dark.
    pub dark_background: String,
}

/// A tag on the Tags page.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagRow {
    /// Its first spelling found.
    pub tag: String,
    /// The open tasks carrying it.
    pub open: f64,
    /// Its colour (a palette name): the one picked, or its automatic one.
    pub color: String,
    /// The colour was picked.
    pub picked: bool,
    /// Its automatic colour, the picker's first swatch.
    pub auto: String,
}

/// `lib/swipe.ts` `SWIPE_ACTIONS`: what a swipe can be set to, in Settings' order, and whether it
/// works on a note too (a note has nothing to complete and no date).
pub const SWIPE_ACTIONS: [(&str, bool); 8] = [
    ("select", true),
    ("complete", false),
    ("delete", true),
    ("today", false),
    ("tomorrow", false),
    ("date", false),
    ("menu", true),
    ("none", false),
];

/// What swiping a row right and left does: an action of [`SWIPE_ACTIONS`], `none` for nothing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Swipes {
    /// Swiped right.
    pub right: String,
    /// Swiped left.
    pub left: String,
}

/// `swipeFits`: whether a swipe set to `action` does something on a row of `kind`.
fn swipe_fits(action: &str, kind: &str) -> bool {
    action != "none"
        && (kind != "note"
            || SWIPE_ACTIONS
                .iter()
                .any(|(a, notes)| *a == action && *notes))
}

/// The row kinds a swipe is worked out for.
const ROW_KINDS: [&str; 2] = ["task", "note"];

/// The Settings screen.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsScreen {
    /// The preferences.
    pub prefs: Prefs,
    /// The preferences the record holds (the others are their fallbacks, which a device's own
    /// earlier choice may stand in for), in `PREFS`' order.
    pub held: Vec<String>,
    /// The accent; `None`: the neutral one, picked on purpose.
    pub accent: Option<String>,
    /// `auto`, `12`, `24`.
    pub time_format: String,
    /// `auto` or a picked order.
    pub date_format: String,
    /// `auto`, `mon`, `sun`.
    pub week_start: String,
    /// What a swipe can be set to (Settings › Gestures), in order.
    pub swipe_options: Vec<String>,
    /// What each direction does on a row of each kind (`task`, `note`; TaskRow.svelte
    /// `swiped`): the synced choice where it fits that kind, else `none`.
    pub swipes: BTreeMap<String, Swipes>,
    /// Every tag, by name (`allTags`).
    pub tags: Vec<TagRow>,
    /// The actions that can show as buttons in a task's details, in the row's order
    /// ([`DETAIL_ACTIONS`]; Settings › Appearance).
    pub detail_options: Vec<String>,
    /// The ones chosen ([`detail_shown`]): in the row's order, a newer app's left out.
    pub detail_shown: Vec<String>,
    /// Settings › Notifications' pickers: their choices and which is picked.
    pub notify: Notify,
    /// How the default reminder's choices are said (the task card's [`reminder_word`]).
    pub reminder_words: ReminderWords,
    /// The sections of a native app's Settings, in the order of its list ([`SECTIONS`]).
    pub sections: Vec<Section>,
    /// What searching Settings finds besides the sections' names ([`SEARCH_ROWS`]).
    pub search: Vec<SearchRow>,
    /// The user's own profile (Settings › Profile, feature `account.profile`): none until the
    /// stored spaces were read; empty fields while they have none yet. Changed with sharing's
    /// `UpdateProfile`.
    pub profile: Option<super::invitations::OwnProfile>,
    /// The picture the user uploaded for their profile, kept while the letters show (settings'
    /// `ownAvatar`): Settings › Profile's Picture shows it again.
    pub own_avatar: Option<String>,
    /// The colours a profile's letters can be on, after the default one (`colors.ts` `PALETTE`).
    pub profile_colors: Vec<String>,
}

/// A section of Settings (`sections.ts` `SETTINGS_SECTIONS`): its id (the web's, so a link
/// names the same page) and the group it's listed under (`None`: the card on top).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Section {
    /// `section-ids.ts` `SETTINGS_SECTION_IDS`.
    pub id: String,
    /// `SETTINGS_GROUPS`' id.
    pub group: Option<String>,
}

/// The sections a native app lists, in the web's order and groups (`sections.ts`), without the
/// ones it never shows there: the desktop app's, the hidden Sync, the admin's and the
/// developer's, and Support Ensydo (never in the Play build: `billing.sells`). Groups need an
/// account: the shell leaves it out without one. The plan is there only where the server has
/// billing and says this account's plan ([`crate::features::plan::PlanView::page`]): the shell
/// leaves it out otherwise.
pub const SECTIONS: [(&str, Option<&str>); 17] = [
    ("profile", None),
    ("appearance", Some("app")),
    ("notifications", Some("app")),
    ("general", Some("app")),
    ("ai", Some("app")),
    ("calendars", Some("connections")),
    ("agents", Some("connections")),
    ("templates", Some("data")),
    ("tags", Some("data")),
    ("data", Some("data")),
    ("import", Some("data")),
    ("plan", Some("account")),
    ("groups", Some("account")),
    ("privacy", Some("account")),
    ("yourfeedback", Some("help")),
    ("help", Some("help")),
    ("about", Some("help")),
];

/// A setting searching Settings finds (`search.ts` `ROWS`): the section it's on, its label (the
/// message's name, which the shell says in its language) and other words people use for it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SearchRow {
    /// A [`SECTIONS`] id.
    pub section: String,
    /// The label's message name (`apps/web/messages`).
    pub label: String,
    /// More words that find it (English, as the web's).
    pub words: String,
}

/// `search.ts` `ROWS`, in its order, the ones a native app has a setting for: without those only a
/// signed-in or local web app shows (its `when`; a native app deletes everything on the device
/// signed in too), and the usage statistics, which the native apps don't have yet.
pub const SEARCH_ROWS: [(&str, &str, &str); 23] = [
    ("general", "settings_language", "locale"),
    ("general", "settings_time_format", "24h 12h am pm clock"),
    ("general", "settings_date_format", ""),
    ("general", "settings_week_start", "monday sunday"),
    ("appearance", "settings_theme", "dark mode light night"),
    ("appearance", "settings_background", "colour color"),
    ("appearance", "settings_density", "compact spacing"),
    ("appearance", "settings_text_size", "font bigger zoom"),
    ("appearance", "settings_animations", "motion reduce"),
    ("appearance", "settings_counts", "sidebar numbers"),
    ("appearance", "settings_progress", "sidebar"),
    ("appearance", "settings_notes_view", "sidebar"),
    ("appearance", "settings_swipe_right", "gesture swipe"),
    ("appearance", "settings_swipe_left", "gesture swipe"),
    ("appearance", "settings_detail_actions", "buttons task"),
    ("notifications", "default_reminder", "alarm alert"),
    ("notifications", "nudge_setting", "late"),
    ("notifications", "settings_activity", "shared"),
    ("ai", "ai_meaning", "ai semantic model"),
    ("data", "settings_backup", "restore copy"),
    ("data", "settings_export", "download json"),
    ("data", "local_delete_group", "reset wipe"),
    ("about", "settings_get_apps", "android desktop download"),
];

/// A section's words in the shell's language, for searching Settings: its name and description.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct SectionWords {
    /// Its name (`sections.ts` `label`).
    pub label: String,
    /// Its description (`desc`); empty: none.
    #[serde(default)]
    pub desc: String,
}

/// What searching Settings found (`search.ts` `SettingsHit`): a setting or a section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SettingsHit {
    /// The section it opens (a [`SECTIONS`] id).
    pub section: String,
    /// What the result says: the setting's label or the section's name, in the shell's words.
    pub title: String,
    /// A setting (shown under its section's name), not a section.
    pub setting: bool,
}

/// Settings' search results ([`ScreenKey::SettingsSearch`](super::ScreenKey::SettingsSearch)).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SettingsHits {
    /// The query they're for, as sent (so the shell says "nothing matches" only for its own).
    pub query: String,
    /// What matches: the settings first, then the sections, each in its table's order.
    pub hits: Vec<SettingsHit>,
}

/// Whether `text`, folded, holds `q` (already folded).
fn holds(text: &str, q: &[u16]) -> bool {
    let f = folded(text);
    let has = |t: &[u16]| t.windows(q.len()).any(|w| w == q);
    has(&f.plain) || f.umlauts.as_deref().is_some_and(has)
}

/// `search.ts` `searchSettings`: the settings ([`SEARCH_ROWS`]) whose label (`labels`, by its
/// message name, in the shell's words) or other words hold `query`, then the sections
/// ([`SECTIONS`], their words in `sections`) whose name or description do; without case or
/// accents. A row or section the shell sent no words for isn't searched.
#[must_use]
pub fn search(
    query: &str,
    labels: &BTreeMap<String, String>,
    sections: &BTreeMap<String, SectionWords>,
) -> SettingsHits {
    let q = units(&matching::fold(query.trim()));
    let mut hits = Vec::new();
    if !q.is_empty() {
        for (section, name, words) in SEARCH_ROWS {
            let Some(label) = labels.get(name) else {
                continue;
            };
            if sections.contains_key(section) && holds(&format!("{label} {words}"), &q) {
                hits.push(SettingsHit {
                    section: section.to_owned(),
                    title: label.clone(),
                    setting: true,
                });
            }
        }
        for (id, _) in SECTIONS {
            let Some(w) = sections.get(id) else {
                continue;
            };
            if holds(&format!("{} {}", w.label, w.desc), &q) {
                hits.push(SettingsHit {
                    section: id.to_owned(),
                    title: w.label.clone(),
                    setting: false,
                });
            }
        }
    }
    SettingsHits {
        query: query.to_owned(),
        hits,
    }
}

/// [`SECTIONS`] and [`SEARCH_ROWS`] as the screen publishes them.
fn sections() -> (Vec<Section>, Vec<SearchRow>) {
    let sections = SECTIONS
        .iter()
        .map(|(id, group)| Section {
            id: (*id).to_owned(),
            group: group.map(str::to_owned),
        })
        .collect();
    let search = SEARCH_ROWS
        .iter()
        .map(|(section, label, words)| SearchRow {
            section: (*section).to_owned(),
            label: (*label).to_owned(),
            words: (*words).to_owned(),
        })
        .collect();
    (sections, search)
}

/// Settings › Notifications' pickers (`NotificationsPage.svelte`): what each offers, in its
/// order, and which is picked. The shell says them in its words and clock.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Notify {
    /// The default reminder's: none (`None`), then `TIMED_REMINDERS`, in minutes from the time.
    pub reminders: Vec<Option<i64>>,
    /// The picked one: one of them, or another offset the record holds.
    pub reminder: Option<i64>,
    /// The overdue digest's: off, then every day and on weekdays at each of [`NUDGE_TIMES`].
    pub nudges: Vec<NudgeChoice>,
    /// The picked one (`nudgeSettingOf`): another time the record holds shows as it is.
    pub nudge: NudgeChoice,
    /// The streak reminder's: off (`None`), then each of [`STREAK_TIMES`].
    pub streaks: Vec<Option<String>>,
    /// The picked one (`streakSettingOf`).
    pub streak: Option<String>,
}

/// An overdue digest choice: its days (`daily`, `weekdays`, `off`) and its time (`HH:mm`; `None`
/// when off). Picking it writes `overdueNudge` and, with a time, `overdueNudgeTime`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NudgeChoice {
    /// On which days.
    pub days: String,
    /// At what time.
    pub time: Option<String>,
}

/// How [`Notify::reminders`] and [`Notify::reminder`] are said: `None` for none.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReminderWords {
    /// Each choice's, in order.
    pub choices: Vec<Option<ReminderWord>>,
    /// The picked one's.
    pub picked: Option<ReminderWord>,
}

/// `settings/choices.ts` `NUDGE_TIMES`: the overdue digest's times.
pub const NUDGE_TIMES: [&str; 7] = [
    "07:00", "08:00", "09:00", "10:00", "12:00", "18:00", "20:00",
];
/// `settings/choices.ts` `STREAK_TIMES`: the streak reminder's times.
pub const STREAK_TIMES: [&str; 8] = [
    "12:00", "15:00", "17:00", "18:00", "19:00", "20:00", "21:00", "22:00",
];

/// The pickers of Settings › Notifications for `prefs`, and how the reminders are said.
#[must_use]
pub fn notify(prefs: &Prefs) -> (Notify, ReminderWords) {
    let reminders: Vec<Option<i64>> = std::iter::once(None)
        .chain(TIMED_REMINDERS.iter().copied().map(Some))
        .collect();
    #[expect(
        clippy::cast_possible_truncation,
        reason = "minutes, far below i64's range"
    )]
    let reminder = prefs.default_reminder.map(|m| m.round() as i64);
    let fields = json!({
        "overdueNudge": prefs.overdue_nudge,
        "overdueNudgeTime": prefs.overdue_nudge_time,
        "streakReminder": prefs.streak_reminder,
        "streakReminderTime": prefs.streak_reminder_time,
    });
    let set = nudge_setting_of(Some(&fields));
    let off = NudgeChoice {
        days: NudgeDays::Off.name().to_owned(),
        time: None,
    };
    let nudge = if set.days == NudgeDays::Off {
        off.clone()
    } else {
        NudgeChoice {
            days: set.days.name().to_owned(),
            time: Some(set.time),
        }
    };
    let nudges = std::iter::once(off)
        .chain(
            [NudgeDays::Daily, NudgeDays::Weekdays]
                .into_iter()
                .flat_map(|days| {
                    NUDGE_TIMES.iter().map(move |t| NudgeChoice {
                        days: days.name().to_owned(),
                        time: Some((*t).to_owned()),
                    })
                }),
        )
        .collect();
    let streak = streak_setting_of(Some(&fields));
    let word = |m: &Option<i64>| m.map(|m| reminder_word(m, true));
    let words = ReminderWords {
        choices: reminders.iter().map(word).collect(),
        picked: word(&reminder),
    };
    let notify = Notify {
        reminders,
        reminder,
        nudges,
        nudge,
        streaks: std::iter::once(None)
            .chain(STREAK_TIMES.iter().map(|t| Some((*t).to_owned())))
            .collect(),
        streak: streak.on.then_some(streak.time),
    };
    (notify, words)
}

/// `detail-actions.ts` `DETAIL_ACTIONS`: a task's actions that can also show as buttons in the
/// bottom row of its details, in the row's order. What isn't chosen stays in ⋯.
pub const DETAIL_ACTIONS: [&str; 14] = [
    "due",
    "deadline",
    "priority",
    "assign",
    "tags",
    "subtask",
    "checklist",
    "attach",
    "comment",
    "activity",
    "follow",
    "pin",
    "link",
    "duplicate",
];

/// `detailActions`: the chosen actions this version knows, in the row's order.
#[must_use]
pub fn detail_shown(chosen: &[String]) -> Vec<String> {
    DETAIL_ACTIONS
        .iter()
        .filter(|a| chosen.iter().any(|c| c == *a))
        .map(|a| (*a).to_owned())
        .collect()
}

/// `toggleDetailAction`: `chosen` with `id` turned on or off, in the row's order; names this
/// version doesn't know (a newer app's) stay, after the known ones.
#[must_use]
pub fn toggle_detail_action(chosen: &[String], id: &str, on: bool) -> Vec<String> {
    let mut set: Vec<String> = chosen.iter().filter(|c| *c != id).cloned().collect();
    if on {
        set.push(id.to_owned());
    }
    let mut out = detail_shown(&set);
    for c in set {
        if !DETAIL_ACTIONS.contains(&c.as_str()) && !out.contains(&c) {
            out.push(c);
        }
    }
    out
}

/// `PREFS`: each preference's name and fallback, in order.
fn fallbacks() -> [(&'static str, Value); 28] {
    let day = json!({ "from": "08:00", "to": "21:00" });
    [
        ("showCounts", json!(true)),
        ("showProgress", json!(false)),
        ("swipeRight", json!("complete")),
        ("swipeLeft", json!("select")),
        ("notifyAssigned", json!(true)),
        ("notifyComments", json!(true)),
        ("notifyCompleted", json!(true)),
        ("notifyAll", json!(false)),
        ("notifyOwnDevices", json!(true)),
        ("linkTitles", json!(false)),
        (
            "defaultReminder",
            json!(ensydo_kernel::repo::settings::DEFAULT_REMINDER),
        ),
        ("overdueNudge", json!("daily")),
        ("overdueNudgeTime", json!("09:00")),
        ("streakReminder", json!("on")),
        (
            "streakReminderTime",
            json!(ensydo_kernel::streak_reminder::DEFAULT_TIME),
        ),
        ("detailActions", json!(["due", "checklist"])),
        ("tips", json!(true)),
        ("tipsSeen", json!({})),
        ("showcases", json!({})),
        (
            "started",
            json!({ "done": {}, "skipped": {}, "hidden": null }),
        ),
        ("calendarHidden", json!([])),
        ("planHours", Value::Array(vec![day; 7])),
        ("habitsHidden", json!([])),
        ("supportPrompts", json!(true)),
        ("askReports", json!(true)),
        ("alwaysReports", json!(false)),
        ("lightBackground", json!("white")),
        ("darkBackground", json!("ash")),
    ]
}

/// The preferences from the record's `fields` (`SyncedSettings.load`): what it has, else the
/// fallback. Held is what the record has, as the web counts it (anything but missing), so the
/// shell never carries a device copy over it; a value of a shape this version can't show (a newer
/// app's) shows as the fallback, where the web would pass it on as it is.
#[must_use]
pub fn prefs(fields: Option<&Obj>) -> (Prefs, Vec<String>) {
    let fallbacks = fallbacks();
    let mut held = Vec::new();
    let mut values = serde_json::Map::new();
    for (name, fallback) in fallbacks {
        let present = fields.and_then(|f| f.get(name));
        if present.is_some() {
            held.push(name.to_owned());
        }
        let had = present.filter(|v| fits(v, &fallback, name));
        values.insert(name.to_owned(), had.cloned().unwrap_or(fallback));
    }
    let get = |name: &str| values.get(name).cloned().unwrap_or(Value::Null);
    let flag = |name: &str| get(name).as_bool().unwrap_or_default();
    let word = |name: &str| get(name).as_str().unwrap_or_default().to_owned();
    let words = |name: &str| typed::<Vec<String>>(get(name)).unwrap_or_default();
    let prefs = Prefs {
        show_counts: flag("showCounts"),
        show_progress: flag("showProgress"),
        swipe_right: word("swipeRight"),
        swipe_left: word("swipeLeft"),
        notify_assigned: flag("notifyAssigned"),
        notify_comments: flag("notifyComments"),
        notify_completed: flag("notifyCompleted"),
        notify_all: flag("notifyAll"),
        notify_own_devices: flag("notifyOwnDevices"),
        link_titles: flag("linkTitles"),
        default_reminder: get("defaultReminder").as_f64(),
        overdue_nudge: word("overdueNudge"),
        overdue_nudge_time: word("overdueNudgeTime"),
        streak_reminder: word("streakReminder"),
        streak_reminder_time: word("streakReminderTime"),
        detail_actions: words("detailActions"),
        tips: flag("tips"),
        tips_seen: get("tipsSeen"),
        showcases: get("showcases"),
        started: get("started"),
        calendar_hidden: words("calendarHidden"),
        plan_hours: get("planHours"),
        habits_hidden: words("habitsHidden"),
        support_prompts: flag("supportPrompts"),
        ask_reports: flag("askReports"),
        always_reports: flag("alwaysReports"),
        light_background: word("lightBackground"),
        dark_background: word("darkBackground"),
    };
    (prefs, held)
}

fn typed<T: DeserializeOwned>(v: Value) -> Option<T> {
    serde_json::from_value(v).ok()
}

/// Whether `v` has the fallback's shape (`defaultReminder` may be `null`).
fn fits(v: &Value, fallback: &Value, name: &str) -> bool {
    match fallback {
        Value::Bool(_) => v.is_boolean(),
        Value::String(_) => v.is_string(),
        Value::Number(_) => v.is_number() || (name == "defaultReminder" && v.is_null()),
        Value::Array(_) => v
            .as_array()
            .is_some_and(|a| name == "planHours" || a.iter().all(Value::is_string)),
        Value::Object(_) => v.is_object(),
        Value::Null => true,
    }
}

/// Tags by name as `localeCompare` puts them, as near as this gets without a locale's collation
/// (`docs/decisions/native-title-sort-collation.md`): without accents and case first (`äpfel`
/// before `errands`), punctuation before digits before letters (`work_x` before `work2`), then
/// as [`collate`] (`cafe` before `Café`).
fn by_name(a: &str, b: &str) -> Ordering {
    // As ICU's root order: punctuation and symbols (ASCII ones in its order) before digits
    // before letters.
    const PUNCTUATION: &str = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$";
    let key = |s: &str| -> Vec<(u8, usize, char)> {
        fold(s)
            .chars()
            .map(|c| {
                if c.is_alphabetic() {
                    (2, 0, c)
                } else if c.is_numeric() {
                    (1, 0, c)
                } else {
                    (0, PUNCTUATION.find(c).unwrap_or(PUNCTUATION.len()), c)
                }
            })
            .collect()
    };
    key(a).cmp(&key(b)).then_with(|| collate(a, b))
}

/// A tag's colour (`app.tagColor`): the one picked in the settings record's `fields`, else its
/// automatic one; `picked` when it was picked (`app.tagColorPicked`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagColor {
    /// A palette name or a custom colour.
    pub color: String,
    /// The colour was picked (else it's the automatic one).
    pub picked: bool,
    /// Its automatic colour, the picker's first swatch.
    pub auto: String,
}

/// [`TagColor`] of `tag`, in any spelling, from the settings record's `fields`.
#[must_use]
pub fn tag_color(fields: Option<&Obj>, tag: &str) -> TagColor {
    let key = tag_key(tag);
    let chosen = fields
        .and_then(|f| f.get("tagColors"))
        .and_then(Value::as_object)
        .and_then(|p| p.get(&key))
        .and_then(Value::as_str);
    let auto = auto_tag_color(&key);
    TagColor {
        color: chosen.unwrap_or(auto).to_owned(),
        picked: chosen.is_some(),
        auto: auto.to_owned(),
    }
}

/// The colours of `tags` ([`tag_color`]), each under the tag as it's written: what a screen draws
/// their dots with.
#[must_use]
pub fn tag_colors<'a>(
    fields: Option<&Obj>,
    tags: impl IntoIterator<Item = &'a str>,
) -> BTreeMap<String, String> {
    tags.into_iter()
        .map(|t| (t.to_owned(), tag_color(fields, t).color))
        .collect()
}

/// Every tag in use (`allTags`), by name, each with its colour: the one picked in the settings
/// record's `fields`, or its automatic one.
#[must_use]
pub fn tag_rows(view: &ViewData, fields: Option<&Obj>) -> Vec<TagRow> {
    let tasks_of =
        |ids: &[String]| -> Vec<&Obj> { ids.iter().filter_map(|id| view.tasks.get(id)).collect() };
    let mut parts: Vec<Vec<&Obj>> = Vec::new();
    for l in view.lists.iter().filter_map(|id| view.all_lists.get(id)) {
        parts.push(tasks_of(&l.open));
        parts.push(tasks_of(&l.done));
    }
    let slices: Vec<&[&Obj]> = parts.iter().map(Vec::as_slice).collect();
    all_tags(&slices, &by_name)
        .into_iter()
        .map(|(tag, open)| {
            let TagColor {
                color,
                picked,
                auto,
            } = tag_color(fields, &tag);
            TagRow {
                color,
                picked,
                auto,
                tag,
                open,
            }
        })
        .collect()
}

/// The Settings screen from the settings record's `fields` (`None`: no record yet).
#[must_use]
pub fn build(view: &ViewData, fields: Option<&Obj>) -> SettingsScreen {
    let (prefs, held) = prefs(fields);
    let text = |k: &str| {
        fields
            .and_then(|f| f.get(k))
            .and_then(Value::as_str)
            .unwrap_or("auto")
            .to_owned()
    };
    // No choice made yet: the default accent; `null` is the neutral one.
    let accent = match fields.and_then(|f| f.get("accent")) {
        None => Some(DEFAULT_ACCENT.to_owned()),
        Some(v) => v.as_str().map(str::to_owned),
    };
    let tags = tag_rows(view, fields);
    let swipes = ROW_KINDS
        .iter()
        .map(|kind| {
            let on = |a: &str| if swipe_fits(a, kind) { a } else { "none" }.to_owned();
            let swipes = Swipes {
                right: on(&prefs.swipe_right),
                left: on(&prefs.swipe_left),
            };
            ((*kind).to_owned(), swipes)
        })
        .collect();
    let (notify, reminder_words) = notify(&prefs);
    let (sections, search) = sections();
    let detail = detail_shown(&prefs.detail_actions);
    SettingsScreen {
        notify,
        reminder_words,
        sections,
        search,
        prefs,
        held,
        accent,
        time_format: text("timeFormat"),
        date_format: text("dateFormat"),
        week_start: text("weekStart"),
        swipe_options: SWIPE_ACTIONS.iter().map(|(a, _)| (*a).to_owned()).collect(),
        swipes,
        tags,
        profile: None,
        detail_options: DETAIL_ACTIONS.iter().map(|a| (*a).to_owned()).collect(),
        detail_shown: detail,
        own_avatar: fields
            .and_then(|f| f.get("ownAvatar"))
            .and_then(Value::as_str)
            .map(str::to_owned),
        profile_colors: super::colors::SWATCHES
            .iter()
            .map(|c| (*c).to_owned())
            .collect(),
    }
}
