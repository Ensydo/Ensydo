//! The routine editor (`apps/web` `HabitEditor.svelte` with its `RoutineOftenPanel`,
//! `RoutineAmountPanel` and `RoutineKindSwitch`, over `routine-editor.ts`): a draft and what its
//! rows and panels show. The shell keeps the draft while the editor is open and sends it back with
//! each change ([`EditorInput::Change`]); the core applies the change by the web's rules (a switch of
//! kind keeps how often where it can, how much stays within what a check-in holds) and words every
//! row. [`crate::features::routine::Event::Save`] writes it.
//!
//! Where a new routine goes (`HabitEditor.svelte`'s list, who, mode and category rows, with
//! `RoutineWhoPanel` and `HabitModeChoice`): the lists it can go into, whose check-ins count in a
//! list shared with others (Together · Each of us, for Do), who does a chore there, and its
//! category when it's the user's own. A list's people are what the screens know of them
//! (`Screens::list_members`); while they aren't known the list reads as not shared.

use ensydo_kernel::js::truthy;
use ensydo_kernel::order::{OrderError, order_between};
use ensydo_kernel::routine_place::{Place, Spot, place_at};
use ensydo_kernel::routines::{Kind as KernelKind, Often, Period, default_step, routine_of};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use super::Cx;
use super::arrange::plain_title;
use super::colors::{self, ColorChange, PALETTE, hue_of};
pub use super::colors::{ColorPanel, CustomHue, Swatch};
use super::members::{self, Fetch, People};
use super::routine_day::Person;
use super::routines::list_people;
use super::routines_page::OftenSays;
use super::task::RepeatFacts;
use ensydo_kernel::routine_taps::MAX_DAY_AMOUNT;

type Obj = Map<String, Value>;

/// The longest description the fields let one type (`routine-description.ts` `DESCRIPTION_MAX`):
/// a longer one from elsewhere is kept, not cut.
pub const DESCRIPTION_MAX: usize = 500;

/// The units How much offers (`routines.ts` `AMOUNT_UNITS`), in the panel's order.
pub const AMOUNT_UNITS: [&str; 6] = ["times", "pages", "min", "km", "glasses", "ml"];

/// The longest own word for a unit (the field's `maxlength`).
pub const OWN_UNIT_MAX: usize = 20;

/// The most reminders a routine has (`schema.ts` `MAX_HABIT_REMINDERS`).
pub const MAX_REMINDERS: usize = 24;

/// `isoTime`: "HH:MM", 00:00–23:59.
fn is_hh_mm(t: &str) -> bool {
    let two = |s: Option<&str>, max: u8| {
        s.is_some_and(|s| {
            s.len() == 2
                && s.bytes().all(|b| b.is_ascii_digit())
                && s.parse::<u8>().is_ok_and(|n| n < max)
        })
    };
    let mut parts = t.split(':');
    two(parts.next(), 24) && two(parts.next(), 60) && parts.next().is_none()
}

/// Every's most (`RoutineOftenPanel.svelte`'s field).
pub const MAX_EVERY: i64 = 999;

/// Do, Avoid or Chore.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    /// Do.
    Build,
    /// Avoid.
    Avoid,
    /// Chore.
    Chore,
}

impl Kind {
    fn kernel(self) -> KernelKind {
        match self {
            Self::Build => KernelKind::Build,
            Self::Avoid => KernelKind::Avoid,
            Self::Chore => KernelKind::Chore,
        }
    }

    const fn name(self) -> &'static str {
        match self {
            Self::Build => "build",
            Self::Avoid => "avoid",
            Self::Chore => "chore",
        }
    }

    fn of(name: Option<&str>) -> Self {
        match name {
            Some("avoid") => Self::Avoid,
            Some("chore") => Self::Chore,
            _ => Self::Build,
        }
    }
}

/// A day, week or month.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Per {
    /// A day.
    Day,
    /// A week.
    Week,
    /// A month.
    Month,
}

impl Per {
    const fn of(p: Period) -> Self {
        match p {
            Period::Day => Self::Day,
            Period::Week => Self::Week,
            Period::Month => Self::Month,
        }
    }
}

/// Counted from: on schedule, or from when it was last done (`from`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Anchor {
    /// On schedule.
    Schedule,
    /// After it's done.
    Done,
}

/// How often, as stored (`routines.ts` `HabitOften`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum DraftOften {
    /// `count` times a `per` (on `days` only, 0 = Sunday); Avoid: at most.
    Times {
        /// A day, week or month.
        per: Per,
        /// How many.
        count: i64,
        /// The weekdays, when only some.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        days: Option<Vec<i64>>,
    },
    /// Every `n` `unit`s.
    Every {
        /// How many units.
        n: i64,
        /// Days, weeks or months.
        unit: Per,
        /// On schedule or after it's done.
        from: Anchor,
    },
}

#[expect(
    clippy::cast_possible_truncation,
    reason = "counts and weekdays are small whole numbers"
)]
fn whole(n: f64) -> i64 {
    if n.is_finite() { n.round() as i64 } else { 0 }
}

impl DraftOften {
    const fn times(per: Per, count: i64) -> Self {
        Self::Times {
            per,
            count,
            days: None,
        }
    }

    const fn every(n: i64, unit: Per) -> Self {
        Self::Every {
            n,
            unit,
            from: Anchor::Done,
        }
    }

    /// As the routine functions read it.
    fn of_json(v: Option<&Value>) -> Self {
        match Often::from_json(v) {
            Often::Times { per, count, days } => Self::Times {
                per: Per::of(per),
                count: whole(count),
                days: days.map(|d| d.into_iter().map(whole).collect()),
            },
            Often::Every { n, unit, from_done } => Self::Every {
                n: whole(n),
                unit: Per::of(unit),
                from: if from_done {
                    Anchor::Done
                } else {
                    Anchor::Schedule
                },
            },
        }
    }

    fn json(&self) -> Value {
        serde_json::to_value(self).unwrap_or(Value::Null)
    }

    /// `sameOften`: weekdays in any order; all seven are every day.
    fn same(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Every { .. }, Self::Every { .. }) => self == other,
            (
                Self::Times {
                    per: a_per,
                    count: a_count,
                    ..
                },
                Self::Times {
                    per: b_per,
                    count: b_count,
                    ..
                },
            ) => a_per == b_per && a_count == b_count && self.some_days() == other.some_days(),
            _ => false,
        }
    }

    /// A day's weekdays when only some, sorted (none listed is every day, as `sameOften` reads it).
    fn some_days(&self) -> Option<Vec<i64>> {
        match self {
            Self::Times {
                per: Per::Day,
                days: Some(d),
                ..
            } if !d.is_empty() && d.len() < 7 => {
                let mut d = d.clone();
                d.sort_unstable();
                Some(d)
            }
            _ => None,
        }
    }

    /// How often as `kind` can have it (Avoid counts times): `routineOf`'s rules.
    fn for_kind(&self, kind: Kind) -> Self {
        let mut f = Obj::new();
        f.insert("goal".into(), json!({ "per": "day", "count": 1 }));
        f.insert("kind".into(), kind.name().into());
        f.insert("often".into(), self.json());
        Self::of_json(routine_of(&f, None).get("often"))
    }

    fn says(&self, kind: Kind, ws: i64) -> OftenSays {
        let often = Often::from_json(Some(&self.json()));
        // The editor words a limit in times, whatever the unit (`routine-editor.ts` `oftenLabel`).
        OftenSays::of(kind.kernel(), &often, "times", 1.0, ws)
    }
}

/// One of How often's presets (`OFTEN_PRESETS`).
#[derive(Debug, Clone, PartialEq, Eq)]
struct OftenPreset {
    id: &'static str,
    often: DraftOften,
}

/// A kind's presets, as the task Repeat menu's (then Custom…).
fn presets(kind: Kind) -> Vec<OftenPreset> {
    let p = |id, often| OftenPreset { id, often };
    match kind {
        Kind::Build => vec![
            p("daily", DraftOften::times(Per::Day, 1)),
            p(
                "weekdays",
                DraftOften::Times {
                    per: Per::Day,
                    count: 1,
                    days: Some(vec![1, 2, 3, 4, 5]),
                },
            ),
            p("week-3", DraftOften::times(Per::Week, 3)),
            p("twice", DraftOften::times(Per::Day, 2)),
            p("few-days", DraftOften::every(3, Per::Day)),
        ],
        Kind::Avoid => vec![
            p("never", DraftOften::times(Per::Day, 0)),
            p("day-1", DraftOften::times(Per::Day, 1)),
            p("week-3", DraftOften::times(Per::Week, 3)),
        ],
        Kind::Chore => vec![
            p("week", DraftOften::every(1, Per::Week)),
            p("weeks-2", DraftOften::every(2, Per::Week)),
            p("month", DraftOften::every(1, Per::Month)),
        ],
    }
}

/// `presetOf`: the preset a how often is, if any.
fn preset_of(kind: Kind, often: &DraftOften) -> Option<&'static str> {
    presets(kind)
        .into_iter()
        .find(|p| p.often.same(often))
        .map(|p| p.id)
}

fn first_preset(kind: Kind) -> DraftOften {
    presets(kind)
        .into_iter()
        .next()
        .map_or_else(|| DraftOften::times(Per::Day, 1), |p| p.often)
}

/// `switchedOften`: how often after a switch of kind: kept where the new kind can have it as it
/// is, else (and from the old kind's default) the new kind's first preset.
fn switched_often(from: Kind, to: Kind, often: &DraftOften) -> DraftOften {
    let first = first_preset(to);
    if often.same(&first_preset(from)) {
        return first;
    }
    if often.for_kind(to).same(often) {
        often.clone()
    } else {
        first
    }
}

/// How much, as stored (`HabitAmount`): a target in a unit, and how much a tap adds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftAmount {
    /// A day's target.
    pub target: i64,
    /// One of [`AMOUNT_UNITS`] or the user's own word.
    pub unit: String,
    /// How much a tap adds.
    pub step: i64,
}

impl DraftAmount {
    /// `ONCE`: a plain routine's.
    fn once() -> Self {
        Self {
            target: 1,
            unit: "times".into(),
            step: 1,
        }
    }

    /// `isOnce`.
    fn is_once(&self) -> bool {
        *self == Self::once()
    }

    fn of_json(v: Option<&Value>) -> Self {
        let num = |k: &str, or: i64| {
            v.and_then(|a| a.get(k))
                .and_then(Value::as_f64)
                .map_or(or, whole)
        };
        match v {
            Some(Value::Object(_)) => Self {
                target: num("target", 1),
                unit: v
                    .and_then(|a| a.get("unit"))
                    .and_then(Value::as_str)
                    .unwrap_or("times")
                    .to_owned(),
                step: num("step", 1),
            },
            _ => Self::once(),
        }
    }

    /// `fitAmount`: the target and step kept within what `often` allows.
    fn fit(&self, often: &DraftOften) -> Self {
        let unit = self.unit.trim();
        Self {
            target: self.target.max(1).min(max_target(often)),
            unit: if unit.is_empty() { "times" } else { unit }.to_owned(),
            step: self.step.clamp(1, MAX_DAY),
        }
    }
}

#[expect(clippy::cast_possible_truncation, reason = "99 999")]
const MAX_DAY: i64 = MAX_DAY_AMOUNT as i64;

/// `targetsADay`: "Twice a day" two; any longer period one.
fn targets_a_day(often: &DraftOften) -> i64 {
    match often {
        DraftOften::Times {
            per: Per::Day,
            count,
            ..
        } => (*count).max(1),
        _ => 1,
    }
}

/// `maxTarget`: a day's target × its count stays within a check-in.
fn max_target(often: &DraftOften) -> i64 {
    MAX_DAY / targets_a_day(often)
}

/// `maxDayCount`: the most a day can count with this target.
fn max_day_count(amount: &DraftAmount) -> i64 {
    (MAX_DAY / amount.target.max(1)).max(1)
}

/// Custom…'s shapes: N times a period, every N, or on some weekdays.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Shape {
    /// N times a day, week or month.
    Times,
    /// Every N days, weeks or months.
    Every,
    /// On some weekdays.
    Days,
}

/// Whose check-ins count in a list shared with others (`HabitMode`): Together or Each of us.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    /// Together: everyone's check-ins count toward one.
    #[default]
    Together,
    /// Each of us: everyone keeps their own.
    Each,
}

impl Mode {
    const fn name(self) -> &'static str {
        match self {
            Self::Together => "together",
            Self::Each => "each",
        }
    }
}

/// Who does a chore (`HabitWho`'s `mode`): anyone, taking turns, or always one person.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WhoMode {
    /// Anyone (also no who, and a mode this version doesn't know).
    Anyone,
    /// Taking turns among `members`.
    Turns,
    /// Always `person`.
    One,
}

/// A stored who (`{mode, members?, person?}`), as `RoutineWhoPanel` reads it.
fn who_parts(who: &Value) -> (WhoMode, Vec<String>, Option<String>) {
    let mode = match who.get("mode").and_then(Value::as_str) {
        Some("turns") => WhoMode::Turns,
        Some("one") => WhoMode::One,
        _ => WhoMode::Anyone,
    };
    let members = who
        .get("members")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_owned)
        .collect();
    let person = who.get("person").and_then(Value::as_str).map(str::to_owned);
    (mode, members, person)
}

/// `RoutineWhoPanel`'s `inTurns` (who's in the turns: everyone until some are switched off) and
/// `person` (the one picked, if among `ids`).
fn turns_and_one(who: &Value, ids: &[String]) -> (WhoMode, Vec<String>, Option<String>) {
    let (mode, members, person) = who_parts(who);
    let in_turns = if mode == WhoMode::Turns {
        members.into_iter().filter(|m| ids.contains(m)).collect()
    } else {
        ids.to_vec()
    };
    let one = person.filter(|p| mode == WhoMode::One && ids.contains(p));
    (mode, in_turns, one)
}

/// `whoFor`: who with only the list's people (`ids`) in it.
fn who_for(who: &Value, ids: &[String]) -> Value {
    let (mode, members, person) = who_parts(who);
    match mode {
        WhoMode::One => match person {
            Some(p) if ids.contains(&p) => who.clone(),
            _ => Value::Null,
        },
        WhoMode::Turns => {
            let members: Vec<String> = members.into_iter().filter(|m| ids.contains(m)).collect();
            if members.is_empty() {
                Value::Null
            } else {
                json!({ "mode": "turns", "members": members })
            }
        }
        WhoMode::Anyone => who.clone(),
    }
}

/// The routine being made or edited, as the shell keeps it while the editor is open.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    /// The routine's id; none for a new one.
    pub id: Option<String>,
    /// Its name, as typed.
    pub name: String,
    /// One line of Markdown, as typed.
    pub description: String,
    /// Its icon.
    pub icon: Option<String>,
    /// Its colour.
    pub color: Option<String>,
    /// Do, Avoid or Chore.
    pub kind: Kind,
    /// How often (a limit for Avoid).
    pub often: DraftOften,
    /// How much.
    pub amount: DraftAmount,
    /// Who does a chore, as stored (kept as it is).
    pub who: Value,
    /// Reminder times ("08:00").
    pub reminders: Vec<String>,
    /// Its category.
    pub category: Option<String>,
    /// How often's Custom… is open.
    pub custom: bool,
    /// The shape picked in Custom… (else the value's).
    pub shape: Option<Shape>,
    /// The list it's in (an edit: not changed here), or a new one goes into (none: Only me).
    #[serde(default)]
    pub list: Option<String>,
    /// A new Do routine in a list shared with others: Together or Each of us.
    #[serde(default)]
    pub mode: Mode,
    /// An edit's draft as the editor opened (the shell sends it back as it came): only what
    /// changed since is saved, so another device's change meanwhile stays.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opened: Option<Box<Draft>>,
    /// A new one's place, when + was let go among the routines on screen: it goes there as long
    /// as its list and category are still that place's ([`order_at`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub place: Option<Place>,
}

/// What the shell asks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum EditorInput {
    /// Opens the editor on routine `id`, or on a new one.
    Start {
        /// The routine; none for a new one.
        id: Option<String>,
        /// The time (ms): picks a new routine's colour among the fewest used.
        now: i64,
        /// A new routine's list (the + in an open list); none: the user's own.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        list: Option<String>,
        /// A new routine's category (a category's +).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        category: Option<String>,
        /// Where + was let go among the routines on screen: its list, category and order are that
        /// place's (none there any more: `list` and `category`, at the end).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        spot: Option<Spot>,
        /// What a new routine starts with (an idea picked, a task made a routine); none: as empty
        /// as any new one. Nothing is written until it's saved.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        given: Option<Box<Given>>,
    },
    /// Applies `change` to `draft`.
    Change {
        /// The draft as it is.
        draft: Box<Draft>,
        /// What the user did.
        change: Change,
    },
    /// Words `draft` again as it is: the shell asks once the people of the draft's list are
    /// known (it shows that list's `members` screen while the editor is open, which fetches them),
    /// so Together · Each of us and Who appear without a change.
    Show {
        /// The draft as it is.
        draft: Box<Draft>,
    },
}

/// What a new routine starts with; what's left out is a new routine's own.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Given {
    /// Its name, or a task's title (its links as their text).
    #[serde(default)]
    pub name: String,
    /// A Lucide icon, by its name (`sprout`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// A palette colour.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// How often.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub often: Option<DraftOften>,
    /// How often, as a task's repeat (where there's no `often`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repeat: Option<GivenRepeat>,
}

/// A task's repeat as its repeat page has it (the facts of
/// [`RepeatFacts`] a routine can say).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GivenRepeat {
    /// `daily`, `weekly`, `monthly` or `yearly`.
    pub freq: String,
    /// Every how many.
    pub interval: i64,
    /// The weekdays a weekly one falls on (0 = Sunday).
    #[serde(default)]
    pub days: Vec<i64>,
    /// The weekdays picked for it; none when it falls on the start's day.
    #[serde(default)]
    pub own_days: Vec<i64>,
    /// Counted from the day it's completed.
    #[serde(default)]
    pub from_done: bool,
}

impl GivenRepeat {
    /// As far as a routine can say it: it has weekdays only every week, no day of the month, and
    /// no years (twelve months each). When it ends and a pause are left out.
    fn often(&self) -> DraftOften {
        let every = |n: i64, unit| DraftOften::Every {
            n: n.clamp(1, MAX_EVERY),
            unit,
            from: if self.from_done {
                Anchor::Done
            } else {
                Anchor::Schedule
            },
        };
        match self.freq.as_str() {
            "daily" if self.interval > 1 => every(self.interval, Per::Day),
            // After it's done with no days of its own it's a week later, not on a weekday.
            "weekly" if self.interval > 1 || (self.from_done && self.own_days.is_empty()) => {
                every(self.interval, Per::Week)
            }
            "weekly" => {
                let mut days = self.days.clone();
                days.retain(|d| (0..7).contains(d));
                days.sort_unstable();
                days.dedup();
                DraftOften::Times {
                    per: Per::Day,
                    count: 1,
                    days: (!days.is_empty() && days.len() < 7).then_some(days),
                }
            }
            "monthly" => every(self.interval, Per::Month),
            "yearly" => every(self.interval.saturating_mul(12), Per::Month),
            _ => DraftOften::times(Per::Day, 1),
        }
    }
}

/// Whether a routine can have a task's rhythm: not weekdays picked in every second (or later)
/// week, not a month's last day, and nothing rarer than [`MAX_EVERY`]. When it ends and a pause
/// aren't its rhythm. What it can is what [`GivenRepeat`] becomes.
pub(crate) fn can_have(r: &RepeatFacts) -> bool {
    let most = match r.freq.as_str() {
        "daily" => MAX_EVERY,
        "weekly" if r.own_days.is_empty() => MAX_EVERY,
        "weekly" => 1,
        "monthly" if !r.last => MAX_EVERY,
        "yearly" if !r.last => MAX_EVERY / 12,
        _ => return false,
    };
    (1..=most).contains(&r.interval)
}

/// What the user did in the editor.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "change",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Change {
    /// Do · Avoid · Chore.
    Kind {
        /// The kind.
        kind: Kind,
    },
    /// A preset of How often, or `custom` for Custom….
    Preset {
        /// Its id.
        id: String,
    },
    /// A shape of Custom….
    Shape {
        /// The shape.
        shape: Shape,
    },
    /// How many times (a number typed).
    Count {
        /// As typed.
        count: i64,
    },
    /// A day, week or month for the times.
    Per {
        /// The period.
        per: Per,
    },
    /// Every how many (a number typed).
    Every {
        /// As typed.
        n: i64,
    },
    /// Every N days, weeks or months.
    Unit {
        /// The unit.
        unit: Per,
    },
    /// On schedule or after it's done.
    From {
        /// Which.
        from: Anchor,
    },
    /// A weekday on or off.
    Day {
        /// 0 = Sunday.
        day: i64,
    },
    /// How much's target (a number typed).
    Target {
        /// As typed.
        target: i64,
    },
    /// How much's unit: one of [`AMOUNT_UNITS`] or the user's own word, as typed.
    AmountUnit {
        /// The unit.
        unit: String,
    },
    /// A Lucide icon picked, by its name (`lucide:<name>`).
    Lucide {
        /// Its name, as Lucide's (`dumbbell`).
        name: String,
    },
    /// An emoji picked (`emoji:<emoji>`).
    Emoji {
        /// The emoji.
        emoji: String,
    },
    /// The icon back to the default (the target).
    NoIcon,
    /// A swatch: a colour of the palette, or none.
    Color {
        /// Its name; none for No colour.
        color: Option<String>,
    },
    /// The Custom swatch: the colour's hue (else 200), as a custom colour.
    CustomColor,
    /// The custom colour's hue (the slider).
    Hue {
        /// 0–359; snapped to steps of 5.
        hue: i64,
    },
    /// The custom colour's strength: Soft, else Vivid.
    Soft {
        /// Soft.
        soft: bool,
    },
    /// A reminder at `time` ("08:00", the device's local time).
    AddReminder {
        /// HH:MM.
        time: String,
    },
    /// The reminder at `time` taken out.
    RemoveReminder {
        /// HH:MM.
        time: String,
    },
    /// How much a tap adds (a number typed).
    Step {
        /// As typed.
        step: i64,
    },
    /// The list a new routine goes into: one of [`Editor::lists`], or none for Only me.
    List {
        /// The list's id; none: Only me.
        list: Option<String>,
    },
    /// Together or Each of us.
    Mode {
        /// Which.
        mode: Mode,
    },
    /// A category of [`Editor::categories`], or none for No category.
    Category {
        /// Its id; none: No category.
        category: Option<String>,
    },
    /// Who does the chore: anyone, taking turns (everyone in them until some are switched off),
    /// or one person (the one picked before, else the first).
    Who {
        /// Which.
        mode: WhoMode,
    },
    /// Someone in the turns switched on or off (the last one stays on).
    Turn {
        /// Their user id.
        person: String,
        /// In the turns.
        on: bool,
    },
    /// The one person who does the chore.
    One {
        /// Their user id.
        person: String,
    },
}

/// A preset as the menu shows it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PresetRow {
    /// Its id (`custom` for Custom…, which has no words here).
    pub id: String,
    /// Its words; none for Custom….
    pub says: Option<OftenSays>,
    /// Picked.
    pub on: bool,
}

/// A weekday's button in On days.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayPick {
    /// 0 = Sunday.
    pub day: i64,
    /// Picked.
    pub on: bool,
}

/// How much's panel.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AmountPanel {
    /// The highest target.
    pub max: i64,
    /// The units to pick, in order.
    pub units: Vec<String>,
    /// The unit is the user's own word.
    pub own: bool,
    /// The longest own word.
    pub own_max: usize,
    /// The most a tap adds.
    pub max_step: i64,
}

/// Custom…'s panel.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomPanel {
    /// The shapes offered (none for Avoid).
    pub shapes: Vec<Shape>,
    /// The shape shown.
    pub shape: Shape,
    /// "At most" before the count (Avoid).
    pub at_most: bool,
    /// The count's least.
    pub min_count: i64,
    /// The count's most.
    pub max_count: i64,
    /// Every's least.
    pub min_every: i64,
    /// Every's most.
    pub max_every: i64,
    /// On schedule · After it's done offered.
    pub from: bool,
    /// The week's days, in the week's order (On days).
    pub days: Vec<DayPick>,
}

/// A list a new routine can go into.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListPick {
    /// Its id.
    pub id: String,
    /// Its name.
    pub name: String,
    /// How many others do routines there (`doingWith`); 0 while its people aren't known.
    pub others: usize,
    /// Picked.
    pub on: bool,
}

/// A category to pick.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryPick {
    /// Its id.
    pub id: String,
    /// Its name.
    pub name: String,
    /// Picked.
    pub on: bool,
}

/// One of the list's people in Who.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhoPerson {
    /// Who (the shell says "You" for the user).
    pub person: Person,
    /// In the turns (Taking turns).
    pub in_turns: bool,
    /// The last one in the turns: their switch can't be turned off.
    pub fixed: bool,
    /// The one person (One person).
    pub one: bool,
}

/// Who does a chore (`RoutineWhoPanel`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhoPanel {
    /// Anyone, Taking turns or One person.
    pub mode: WhoMode,
    /// The list's people, the user first.
    pub people: Vec<WhoPerson>,
}

/// The editor: the draft and what each row and panel shows.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Editor {
    /// The draft, changed.
    pub draft: Draft,
    /// A new routine (New routine, Create) or an edit (Edit routine, Save).
    pub creating: bool,
    /// How often's row is Limit (Avoid).
    pub limit: bool,
    /// How often in words, for its row.
    pub often: OftenSays,
    /// How often's presets, then Custom….
    pub presets: Vec<PresetRow>,
    /// Custom… is shown.
    pub custom: bool,
    /// Custom…'s panel.
    pub panel: CustomPanel,
    /// How much's row shows (a chore's only once Custom… is open, or it has one).
    pub show_amount: bool,
    /// How much is once ("Once"), else its target in its unit.
    pub once: bool,
    /// How much's panel.
    pub amount: AmountPanel,
    /// The colour's swatches.
    pub colors: ColorPanel,
    /// Another reminder can be added (fewer than [`MAX_REMINDERS`]).
    pub can_add_reminder: bool,
    /// The longest description.
    pub description_max: usize,
    /// The list row shows (a new routine, with a list to go into).
    pub show_list: bool,
    /// The lists a new routine can go into, after Only me (on when none of them is).
    pub lists: Vec<ListPick>,
    /// A new routine goes into one of [`Self::lists`].
    pub in_list: bool,
    /// That list has others in it.
    pub shared: bool,
    /// Together · Each of us shows (a new Do routine in a list shared with others).
    pub show_mode: bool,
    /// The category row shows (there are categories, and it's the user's own).
    pub show_category: bool,
    /// The categories, after No category (on when none of them is).
    pub categories: Vec<CategoryPick>,
    /// Who shows (a chore in a list shared with others).
    pub show_who: bool,
    /// Who's panel (its people empty when it doesn't show).
    pub who: WhoPanel,
}

/// What saving a draft depends on besides the draft (`HabitEditor.svelte`'s `inList`, `shared`,
/// `showWho` and `people`, and the categories).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Setting {
    /// The user's categories' ids.
    pub categories: Vec<String>,
    /// A new routine goes into its list.
    pub in_list: bool,
    /// That list has others in it.
    pub shared: bool,
    /// Who shows: the list's people's ids (the user first).
    pub who: Option<Vec<String>>,
}

/// What the rows that place the routine show for a draft.
struct Places {
    lists: Vec<ListPick>,
    categories: Vec<CategoryPick>,
    in_list: bool,
    shared: bool,
    /// The people of the list the routine is (or goes) in, when someone else is in it.
    people: Option<Vec<Person>>,
}

impl Places {
    fn ids(&self) -> Vec<String> {
        self.people.iter().flatten().map(|p| p.id.clone()).collect()
    }
}

/// `others` (`doingWith`): a list's people other than the user who do routines there; none while
/// they aren't known.
fn others<'a>(
    list: &str,
    me: Option<&str>,
    members_of: &dyn Fn(&str) -> Option<&'a People>,
) -> Vec<String> {
    members_of(list)
        .and_then(|p| list_people(&p.members, me))
        .into_iter()
        .flatten()
        .filter(|id| Some(id.as_str()) != me)
        .collect()
}

/// The lists a new routine can go into (`habits.lists`): not the Inbox, an archived list, an
/// area or a list made for a routine.
fn list_choices(view: &ViewData) -> impl Iterator<Item = (&String, &Obj)> {
    view.lists
        .iter()
        .filter_map(|id| view.all_lists.get(id).map(|l| (id, &l.fields)))
        .filter(|(id, f)| {
            view.inbox.as_ref() != Some(*id)
                && !truthy(f.get("inbox"))
                && !truthy(f.get("archivedAt"))
                && !truthy(f.get("forRoutine"))
                && f.get("kind").and_then(Value::as_str) != Some("area")
        })
}

/// Where `d` goes and who does it, in `cx` over `view`; `members_of`: a list's people as known.
fn places<'a>(
    view: &ViewData,
    cx: &Cx,
    members_of: &dyn Fn(&str) -> Option<&'a People>,
    d: &Draft,
) -> Places {
    let me = cx.me.as_deref();
    let creating = d.id.is_none();
    let lists: Vec<ListPick> = list_choices(view)
        .map(|(id, f)| ListPick {
            id: id.clone(),
            name: f
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned(),
            others: others(id, me, members_of).len(),
            on: d.list.as_ref() == Some(id),
        })
        .collect();
    let picked = lists.iter().find(|l| l.on);
    let in_list = creating && picked.is_some();
    let shared = in_list && picked.is_some_and(|l| l.others > 0);
    let categories = view
        .habit_categories
        .iter()
        .filter_map(|c| {
            let id = c.get("id").and_then(Value::as_str)?;
            Some(CategoryPick {
                id: id.to_owned(),
                name: c
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
                on: d.category.as_deref() == Some(id),
            })
        })
        .collect();
    // The list the routine is (or goes) in, when someone else is in it: a chore's Who. An
    // edit's is the routine's list as it is now (another device may have moved it since the
    // editor opened), not the draft's.
    let who_list = match d.id.as_deref() {
        None => picked.map(|l| l.id.as_str()),
        Some(id) => view
            .habits
            .iter()
            .chain(&view.archived_habits)
            .find(|h| h.get("id").and_then(Value::as_str) == Some(id))
            .and_then(|h| h.get("listId"))
            .and_then(Value::as_str)
            .filter(|l| !l.is_empty()),
    };
    let people = who_list.and_then(|list| {
        let others = others(list, me, members_of);
        if others.is_empty() {
            return None;
        }
        let rows = members_of(list).map(|p| members::build(view, cx, list, Some(p), Fetch::Ready));
        let person = |user: &str| {
            let (name, avatar) = rows
                .iter()
                .flat_map(|r| &r.people)
                .find(|r| r.id == user)
                .map_or_else(
                    || members::person_of(view, user),
                    |r| (r.name.clone(), r.avatar.clone()),
                );
            Person {
                id: user.to_owned(),
                name,
                you: Some(user) == me,
                avatar,
            }
        };
        Some(
            me.into_iter()
                .chain(others.iter().map(String::as_str))
                .map(person)
                .collect(),
        )
    });
    Places {
        lists,
        categories,
        in_list,
        shared,
        people,
    }
}

/// What saving `d` depends on, in `cx` over `view`; `members_of`: a list's people as known.
#[must_use]
pub fn setting<'a>(
    view: &ViewData,
    cx: &Cx,
    members_of: &dyn Fn(&str) -> Option<&'a People>,
    d: &Draft,
) -> Setting {
    let p = places(view, cx, members_of, d);
    Setting {
        categories: p.categories.iter().map(|c| c.id.clone()).collect(),
        in_list: p.in_list,
        shared: p.shared,
        who: (d.kind == Kind::Chore && p.people.is_some()).then(|| p.ids()),
    }
}

/// The editor for `input` in `cx`, over `view`; none for a routine that isn't there, or one the
/// user only watches. `members_of`: a list's people as the screens know them.
#[must_use]
pub fn editor<'a>(
    view: &ViewData,
    cx: &Cx,
    members_of: &dyn Fn(&str) -> Option<&'a People>,
    input: EditorInput,
) -> Option<Editor> {
    let draft = match input {
        EditorInput::Start { id: Some(id), .. } => start(view, &id)?,
        EditorInput::Start {
            id: None,
            now,
            list,
            category,
            spot,
            given,
        } => {
            let place = spot.and_then(|s| {
                let lists: Vec<String> = list_choices(view).map(|(id, _)| id.clone()).collect();
                place_at(&view.habits, &lists, &s)
            });
            let (list, category) = match &place {
                Some(p) => (p.list_id.clone(), p.category.clone()),
                None => (list, category),
            };
            let d = Draft {
                list,
                category,
                place,
                ..new_draft(view, now)
            };
            match given {
                Some(g) => started(d, *g),
                None => d,
            }
        }
        EditorInput::Show { draft } => *draft,
        EditorInput::Change { draft, change } => {
            let before = places(view, cx, members_of, &draft);
            changed(*draft, change, &before)
        }
    };
    let at = places(view, cx, members_of, &draft);
    Some(shown(draft, cx.week_start, at))
}

/// A routine's draft as it is.
fn start(view: &ViewData, id: &str) -> Option<Draft> {
    let h = view
        .habits
        .iter()
        .chain(&view.archived_habits)
        .find(|h| h.get("id").and_then(Value::as_str) == Some(id))?;
    if truthy(h.get("watching")) {
        return None;
    }
    let text = |k: &str| h.get(k).and_then(Value::as_str).map(str::to_owned);
    let r = h.get("routine");
    let kind = Kind::of(r.and_then(|r| r.get("kind")).and_then(Value::as_str));
    let draft = Draft {
        id: Some(id.to_owned()),
        name: text("name").unwrap_or_default(),
        description: text("description").unwrap_or_default(),
        icon: text("icon"),
        color: text("color"),
        kind,
        often: DraftOften::of_json(r.and_then(|r| r.get("often"))),
        amount: DraftAmount::of_json(r.and_then(|r| r.get("amount"))),
        who: r.and_then(|r| r.get("who")).cloned().unwrap_or(Value::Null),
        reminders: h
            .get("reminders")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect(),
        category: text("category"),
        custom: false,
        shape: None,
        list: text("listId").filter(|l| !l.is_empty()),
        mode: Mode::Together,
        opened: None,
        place: None,
    };
    Some(Draft {
        opened: Some(Box::new(draft.clone())),
        ..draft
    })
}

/// A new routine's draft: every day, once, in a colour the fewest lists and routines have.
fn new_draft(view: &ViewData, now: i64) -> Draft {
    // `usedColors`: the open lists' and the routines'.
    let lists = view
        .lists
        .iter()
        .filter_map(|id| view.all_lists.get(id))
        .map(|l| &l.fields);
    let used = lists
        .chain(&view.habits)
        .filter_map(|x| x.get("color").and_then(Value::as_str));
    Draft {
        id: None,
        name: String::new(),
        description: String::new(),
        icon: None,
        color: Some(fresh_color(used, now).to_owned()),
        kind: Kind::Build,
        often: DraftOften::times(Per::Day, 1),
        amount: DraftAmount::once(),
        who: Value::Null,
        reminders: Vec::new(),
        category: None,
        custom: false,
        shape: None,
        list: None,
        mode: Mode::Together,
        opened: None,
        place: None,
    }
}

/// The new draft `d` with what it's `given`.
fn started(mut d: Draft, given: Given) -> Draft {
    d.name = one_line(&plain_title(&given.name));
    if let Some(icon) = given.icon.as_deref().and_then(lucide_icon) {
        d.icon = Some(icon);
    }
    if given.color.is_some() {
        recolor(&mut d, ColorChange::Color { color: given.color });
    }
    if let Some(often) = given.often.or_else(|| given.repeat.map(|r| r.often())) {
        set_often(&mut d, often);
    }
    d
}

/// A Lucide icon as stored (`lucide:<name>`); none for what can't be one's name.
fn lucide_icon(name: &str) -> Option<String> {
    let ok = !name.is_empty()
        && name.len() <= 64
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    ok.then(|| format!("lucide:{name}"))
}

/// `freshColor`: one of the palette's, preferring a hue none of `used` has, else one used the
/// fewest times; `now` picks among those (the web's `Math.random`).
fn fresh_color<'a>(used: impl Iterator<Item = &'a str>, now: i64) -> &'static str {
    let mut by_hue = std::collections::BTreeMap::<i64, usize>::new();
    for c in used {
        if let Some(h) = hue_of(c) {
            *by_hue.entry(h).or_default() += 1;
        }
    }
    let uses = |hue: i64| by_hue.get(&hue).copied().unwrap_or(0);
    let fewest = PALETTE.iter().map(|c| uses(c.1)).min().unwrap_or(0);
    let pick: Vec<&str> = PALETTE
        .iter()
        .filter(|c| uses(c.1) == fewest)
        .map(|c| c.0)
        .collect();
    let n = u64::try_from(pick.len().max(1)).unwrap_or(1);
    let i = usize::try_from(now.unsigned_abs() % n).unwrap_or(0);
    pick.get(i).copied().unwrap_or("blue")
}

/// The draft's colour after a pick of the colour's swatches.
fn recolor(d: &mut Draft, change: ColorChange) {
    d.color = colors::apply(d.color.take(), change);
}

/// The shape Custom… shows: the one picked, else the value's.
fn shape_of(d: &Draft) -> Shape {
    d.shape.unwrap_or(match &d.often {
        DraftOften::Every { .. } => Shape::Every,
        DraftOften::Times { .. } if d.often.some_days().is_some() => Shape::Days,
        DraftOften::Times { .. } => Shape::Times,
    })
}

/// `setOften`: how often, and how much fitted to it.
fn set_often(d: &mut Draft, often: DraftOften) {
    d.amount = d.amount.fit(&often);
    d.often = often;
}

/// The count's least and most: Avoid from 0 (never); a day's count × target within a check-in.
fn count_range(d: &Draft) -> (i64, i64) {
    let min = i64::from(d.kind != Kind::Avoid);
    let max = match d.often {
        DraftOften::Times { per: Per::Day, .. } => max_day_count(&d.amount).min(99),
        _ => 99,
    };
    (min, max)
}

/// `draft` with `change` applied, as the editor's panels apply it; `at`: where it is before.
fn changed(mut d: Draft, change: Change, at: &Places) -> Draft {
    match change {
        Change::Kind { kind } if kind != d.kind => {
            let often = switched_often(d.kind, kind, &d.often);
            set_often(&mut d, often);
            d.kind = kind;
            d.custom = false;
            d.shape = None;
        }
        Change::Kind { .. } => {}
        Change::Preset { id } => {
            d.custom = id == "custom";
            d.shape = None;
            if let Some(p) = presets(d.kind).into_iter().find(|p| p.id == id) {
                set_often(&mut d, p.often);
            }
        }
        Change::Shape { shape } if shape != shape_of(&d) && d.kind != Kind::Avoid => {
            d.shape = Some(shape);
            let often = match shape {
                Shape::Every => DraftOften::Every {
                    n: 2,
                    unit: Per::Day,
                    from: if d.kind == Kind::Chore {
                        Anchor::Done
                    } else {
                        Anchor::Schedule
                    },
                },
                Shape::Days => DraftOften::Times {
                    per: Per::Day,
                    count: 1,
                    days: Some(vec![1, 3, 5]),
                },
                Shape::Times => DraftOften::times(Per::Week, 3),
            };
            set_often(&mut d, often);
        }
        Change::Shape { .. } => {}
        Change::Count { count } => {
            let (min, max) = count_range(&d);
            if let DraftOften::Times { per, days, .. } = &d.often {
                let often = DraftOften::Times {
                    per: *per,
                    count: count.clamp(min, max),
                    days: days.clone(),
                };
                set_often(&mut d, often);
            }
        }
        Change::Per { per } => {
            if let DraftOften::Times { count, .. } = d.often {
                let count = if per == Per::Day {
                    count.min(max_day_count(&d.amount))
                } else {
                    count
                };
                set_often(&mut d, DraftOften::times(per, count));
            }
        }
        Change::Every { n } => {
            if let DraftOften::Every { unit, from, .. } = d.often {
                let often = DraftOften::Every {
                    n: n.clamp(1, MAX_EVERY),
                    unit,
                    from,
                };
                set_often(&mut d, often);
            }
        }
        Change::Unit { unit } => {
            if let DraftOften::Every { n, from, .. } = d.often {
                set_often(&mut d, DraftOften::Every { n, unit, from });
            }
        }
        Change::From { from } => {
            if let DraftOften::Every { n, unit, .. } = d.often
                && d.kind != Kind::Avoid
            {
                set_often(&mut d, DraftOften::Every { n, unit, from });
            }
        }
        Change::Day { day } => {
            if let DraftOften::Times { days, .. } = &d.often
                && (0..7).contains(&day)
            {
                let mut next = days.clone().unwrap_or_default();
                if let Some(i) = next.iter().position(|&x| x == day) {
                    next.remove(i);
                } else {
                    next.push(day);
                    next.sort_unstable();
                }
                // At least one day; all seven are every day.
                if !next.is_empty() {
                    let often = DraftOften::Times {
                        per: Per::Day,
                        count: 1,
                        days: Some(next),
                    };
                    set_often(&mut d, often);
                }
            }
        }
        Change::Target { target } => {
            d.amount = DraftAmount {
                target,
                ..d.amount.clone()
            }
            .fit(&d.often);
        }
        Change::AmountUnit { unit } => {
            let unit: String = unit.trim().chars().take(OWN_UNIT_MAX).collect();
            let unit = if unit.is_empty() {
                "times".to_owned()
            } else {
                unit
            };
            if unit != d.amount.unit {
                // A sensible step for a unit picked (5 pages, 250 ml); an own word keeps its step.
                let step = if AMOUNT_UNITS.contains(&unit.as_str()) {
                    i64::from(default_step(&unit))
                } else {
                    d.amount.step
                };
                d.amount = DraftAmount {
                    target: d.amount.target,
                    unit,
                    step,
                }
                .fit(&d.often);
            }
        }
        Change::Step { step } => {
            d.amount = DraftAmount {
                step,
                ..d.amount.clone()
            }
            .fit(&d.often);
        }
        Change::Lucide { name } => {
            if let Some(icon) = lucide_icon(&name) {
                d.icon = Some(icon);
            }
        }
        Change::Emoji { emoji } => {
            let e = emoji.trim();
            // One emoji (with its joiners and skin tone), never words: no ASCII letters, spaces or
            // controls, and something beyond ASCII (a keycap is a digit and its marks, 1️⃣).
            let ok = !e.is_empty()
                && e.len() <= 64
                && !e.is_ascii()
                && !e
                    .chars()
                    .any(|c| c.is_ascii_alphabetic() || c.is_whitespace() || c.is_control());
            if ok {
                d.icon = Some(format!("emoji:{e}"));
            }
        }
        Change::NoIcon => d.icon = None,
        Change::AddReminder { time } => {
            if is_hh_mm(&time) && !d.reminders.contains(&time) && d.reminders.len() < MAX_REMINDERS
            {
                d.reminders.push(time);
                d.reminders.sort();
            }
        }
        Change::RemoveReminder { time } => d.reminders.retain(|t| *t != time),
        // The colour's swatches, as the list editor's (`colors::apply`).
        Change::Color { color } => recolor(&mut d, ColorChange::Color { color }),
        Change::CustomColor => recolor(&mut d, ColorChange::CustomColor),
        Change::Hue { hue } => recolor(&mut d, ColorChange::Hue { hue }),
        Change::Soft { soft } => recolor(&mut d, ColorChange::Soft { soft }),
        // An edit's list isn't changed here (Move is the details').
        Change::List { list } if d.id.is_none() => match list {
            None => d.list = None,
            Some(l) if at.lists.iter().any(|x| x.id == l) => d.list = Some(l),
            Some(_) => {}
        },
        Change::List { .. } => {}
        Change::Mode { mode } => d.mode = mode,
        Change::Category { category } => match category {
            None => d.category = None,
            Some(c) if at.categories.iter().any(|x| x.id == c) => d.category = Some(c),
            Some(_) => {}
        },
        Change::Who { mode } => {
            let ids = at.ids();
            let (_, in_turns, one) = turns_and_one(&d.who, &ids);
            match mode {
                WhoMode::Anyone => d.who = json!({ "mode": "anyone" }),
                WhoMode::Turns => d.who = json!({ "mode": "turns", "members": in_turns }),
                WhoMode::One => {
                    if let Some(p) = one.or_else(|| ids.first().cloned()) {
                        d.who = json!({ "mode": "one", "person": p });
                    }
                }
            }
        }
        Change::Turn { person, on } => {
            let ids = at.ids();
            let (_, in_turns, _) = turns_and_one(&d.who, &ids);
            let next: Vec<&String> = ids
                .iter()
                .filter(|x| {
                    if **x == person {
                        on
                    } else {
                        in_turns.contains(x)
                    }
                })
                .collect();
            // Someone has to take the turns.
            if !next.is_empty() {
                d.who = json!({ "mode": "turns", "members": next });
            }
        }
        Change::One { person } => {
            if at.ids().contains(&person) {
                d.who = json!({ "mode": "one", "person": person });
            }
        }
    }
    d
}

/// What the editor shows for `d`, placed as `at` says.
fn shown(d: Draft, ws: i64, at: Places) -> Editor {
    let preset = preset_of(d.kind, &d.often);
    let custom = d.custom || preset.is_none();
    let presets = presets(d.kind)
        .into_iter()
        .map(|p| PresetRow {
            id: p.id.to_owned(),
            says: Some(p.often.says(d.kind, ws)),
            on: !custom && preset == Some(p.id),
        })
        .chain(std::iter::once(PresetRow {
            id: "custom".into(),
            says: None,
            on: custom,
        }))
        .collect();
    let (min_count, max_count) = count_range(&d);
    let picked = match &d.often {
        DraftOften::Times {
            days: Some(days), ..
        } => days.clone(),
        _ => Vec::new(),
    };
    let panel = CustomPanel {
        shapes: if d.kind == Kind::Avoid {
            Vec::new()
        } else {
            vec![Shape::Times, Shape::Every, Shape::Days]
        },
        shape: shape_of(&d),
        at_most: d.kind == Kind::Avoid,
        min_count,
        max_count,
        min_every: 1,
        max_every: MAX_EVERY,
        from: d.kind != Kind::Avoid,
        days: (0..7)
            .map(|i| {
                let day = (ws + i).rem_euclid(7);
                DayPick {
                    day,
                    on: picked.contains(&day),
                }
            })
            .collect(),
    };
    let once = d.amount.is_once();
    let show_who = d.kind == Kind::Chore && at.people.is_some();
    Editor {
        creating: d.id.is_none(),
        limit: d.kind == Kind::Avoid,
        often: d.often.says(d.kind, ws),
        presets,
        custom,
        panel,
        show_amount: d.kind != Kind::Chore || custom || !once,
        once,
        amount: AmountPanel {
            max: max_target(&d.often),
            units: AMOUNT_UNITS.iter().map(|&u| u.to_owned()).collect(),
            own: !AMOUNT_UNITS.contains(&d.amount.unit.as_str()),
            own_max: OWN_UNIT_MAX,
            max_step: MAX_DAY,
        },
        can_add_reminder: d.reminders.len() < MAX_REMINDERS,
        colors: colors::panel(d.color.as_deref()),
        description_max: DESCRIPTION_MAX,
        show_list: d.id.is_none() && !at.lists.is_empty(),
        in_list: at.in_list,
        shared: at.shared,
        show_mode: at.shared && d.kind == Kind::Build,
        show_category: !at.categories.is_empty() && !at.in_list,
        show_who,
        who: who_panel(&d.who, at.people.filter(|_| show_who).unwrap_or_default()),
        lists: at.lists,
        categories: at.categories,
        draft: d,
    }
}

/// Who's panel for `who` among `people`.
fn who_panel(who: &Value, people: Vec<Person>) -> WhoPanel {
    let ids: Vec<String> = people.iter().map(|p| p.id.clone()).collect();
    let (mode, in_turns, one) = turns_and_one(who, &ids);
    WhoPanel {
        mode,
        people: people
            .into_iter()
            .map(|person| {
                let turn = in_turns.contains(&person.id);
                WhoPerson {
                    in_turns: turn,
                    fixed: turn && in_turns.len() == 1,
                    one: one.as_ref() == Some(&person.id),
                    person,
                }
            })
            .collect(),
    }
}

/// `oneLine`: line breaks and tabs become spaces, other control characters go; trimmed.
pub(crate) fn one_line(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\r' || c == '\n' {
            // `\s*[\r\n]+\s*` → one space.
            while out.ends_with(char::is_whitespace) {
                out.pop();
            }
            while chars.peek().is_some_and(|c| c.is_whitespace()) {
                chars.next();
            }
            out.push(' ');
        } else if c == '\t' {
            out.push(' ');
        } else if !c.is_control() || u32::from(c) > 0x7f {
            out.push(c);
        }
    }
    out.trim().to_owned()
}

/// What saving `d` writes (`HabitEditor.svelte` `save`): the record's changes, an edit's only
/// what differs from the draft it opened with; none without a name. `at`: where it goes
/// ([`setting`]). A new routine's list isn't among them: it's `create_habit`'s (`d.list` when
/// `at.in_list`).
#[must_use]
pub fn changes(d: &Draft, at: &Setting) -> Option<Obj> {
    let mut c = values(d, at)?;
    if let Some(was) = d.opened.as_deref().and_then(|o| values(o, at)) {
        c.retain(|k, v| was.get(k) != Some(v));
    }
    Some(c)
}

/// A new routine's order: where + was let go, while it still goes into that list or category
/// (`changes` as [`changes`] has them, `list` the one it's saved in); else the last of all.
///
/// # Errors
/// The last one's order isn't a key.
pub fn order_at(
    view: &ViewData,
    d: &Draft,
    list: Option<&str>,
    changes: &Obj,
) -> Result<String, OrderError> {
    let category = changes.get("category").and_then(Value::as_str);
    if let Some(p) = &d.place
        && p.list_id.as_deref() == list
        && p.category.as_deref() == category
    {
        return Ok(p.order.clone());
    }
    let last = view.habits.last().and_then(|h| h.get("order"));
    order_between(last.and_then(Value::as_str), None)
}

/// All that `d` holds, as it's stored.
fn values(d: &Draft, at: &Setting) -> Option<Obj> {
    let name = d.name.trim();
    if name.is_empty() {
        return None;
    }
    let mut reminders = d.reminders.clone();
    reminders.sort();
    reminders.dedup();
    let amount = d.amount.fit(&d.often);
    let mut c = Obj::new();
    c.insert("name".into(), name.into());
    c.insert(
        "description".into(),
        // Not cut: the field stops typing past DESCRIPTION_MAX, and a longer one from
        // elsewhere stays as it is (`routine-description.ts`: "the record takes more").
        one_line(&d.description).into(),
    );
    c.insert("icon".into(), d.icon.clone().into());
    c.insert("color".into(), d.color.clone().into());
    c.insert("kind".into(), d.kind.name().into());
    c.insert("often".into(), d.often.json());
    c.insert(
        "amount".into(),
        if amount.is_once() {
            Value::Null
        } else {
            serde_json::to_value(&amount).unwrap_or(Value::Null)
        },
    );
    // Who as the list has it (a list changed after picking: anyone); a routine edited where
    // there's no Who to show keeps its own; a new one, or one that isn't a chore, has none.
    if let Some(ids) = &at.who {
        c.insert("who".into(), who_for(&d.who, ids));
    } else if d.id.is_none() || d.kind != Kind::Chore {
        c.insert("who".into(), Value::Null);
    }
    c.insert("reminders".into(), reminders.into());
    // Categories are the user's own: none for a routine going into a list.
    c.insert(
        "category".into(),
        d.category
            .as_ref()
            .filter(|cat| !at.in_list && at.categories.contains(cat))
            .map_or(Value::Null, |cat| Value::from(cat.as_str())),
    );
    if d.id.is_none() && at.in_list {
        let mode = if at.shared && d.kind == Kind::Build {
            d.mode
        } else {
            Mode::Together
        };
        c.insert("mode".into(), mode.name().into());
    }
    Some(c)
}

#[cfg(test)]
mod tests {
    use super::{
        Anchor, DraftAmount, DraftOften, Kind, Per, fresh_color, one_line, switched_often,
    };

    #[test]
    fn a_switch_of_kind_keeps_how_often_where_it_can() {
        let week3 = DraftOften::times(Per::Week, 3);
        assert_eq!(switched_often(Kind::Build, Kind::Avoid, &week3), week3);
        // From the old kind's default: the new kind's first preset.
        let daily = DraftOften::times(Per::Day, 1);
        assert_eq!(
            switched_often(Kind::Build, Kind::Avoid, &daily),
            DraftOften::times(Per::Day, 0)
        );
        assert_eq!(
            switched_often(Kind::Build, Kind::Chore, &daily),
            DraftOften::every(1, Per::Week)
        );
        // Avoid can't have every N days: Never.
        let every = DraftOften::Every {
            n: 4,
            unit: Per::Day,
            from: Anchor::Schedule,
        };
        assert_eq!(
            switched_often(Kind::Build, Kind::Avoid, &every),
            DraftOften::times(Per::Day, 0)
        );
        assert_eq!(switched_often(Kind::Build, Kind::Chore, &every), every);
    }

    #[test]
    fn how_much_stays_within_a_check_in() {
        let twice = DraftOften::times(Per::Day, 2);
        let a = DraftAmount {
            target: 90_000,
            unit: " pages ".into(),
            step: 0,
        };
        assert_eq!(
            a.fit(&twice),
            DraftAmount {
                target: 49_999,
                unit: "pages".into(),
                step: 1
            }
        );
        assert!(DraftAmount::once().is_once());
    }

    #[test]
    fn one_line_is_the_webs() {
        assert_eq!(one_line("  a \r\n\n  b\tc\u{7}d  "), "a b cd");
        assert_eq!(one_line("x\n"), "x");
    }

    #[test]
    fn a_fresh_colour_is_one_no_list_or_routine_has_yet() {
        let used: Vec<&str> = vec![
            "red", "orange", "amber", "yellow", "lime", "green", "emerald", "teal", "cyan", "sky",
            "blue", "indigo", "violet", "purple", "hue:330", "pink",
        ];
        // Rose (5) and mauve (320) are the hues left; the soft ones share their vivid twins'.
        assert_eq!(fresh_color(used.iter().copied(), 0), "rose");
        assert_eq!(fresh_color(used.iter().copied(), 1), "mauve");
    }
}
