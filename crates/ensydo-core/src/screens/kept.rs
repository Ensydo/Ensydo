//! The screens kept on the device for the next cold start (iwSTm6K1): reading every record of a
//! large account takes seconds on a phone, so a start shows the models the app last had at once,
//! and works them out again once every record is read.
//!
//! [`super::Event::Keep`] (the app went to the background) writes the shown screens' models, and
//! Today's even when it isn't shown, to the store's meta under [`KEY`] (sealed with the device's
//! storage key, as every record). [`super::Event::Start`] reads them before every record: a shown
//! screen with a kept model shows it until the records are read; then every shown screen is
//! worked out from them, and one whose model is the same isn't told again.
//!
//! Kept models are only taken for the same context: the same day, zone, user, Inbox name,
//! language and week, written in the same [`SHAPE`] (a model that no longer reads isn't taken
//! either). Either way they're only shown until every record is read. A screen whose model is large (a list of thousands) isn't kept: it would
//! cost more to write and read than it saves.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use ensydo_types::protocol::SpaceInfo;

use super::{Cx, Language, Screen, ScreenKey};

/// The meta key the kept screens are written under.
pub(super) const KEY: &str = "keptScreens";

/// The kept models' shape: raise it when a model's meaning changes in a way that still reads
/// (a field with a default, a value that now means something else), so the last run's aren't
/// shown.
const SHAPE: u32 = 2;

/// A model over this many bytes of JSON isn't kept.
const MAX_BYTES: usize = 256 * 1024;

/// The context the models were worked out in.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Context {
    shape: u32,
    today: String,
    zone: String,
    me: Option<String>,
    inbox_name: String,
    language: Language,
    week_start: i64,
}

impl Context {
    fn of(cx: &Cx, zone: &str) -> Self {
        Self {
            shape: SHAPE,
            today: cx.today.clone(),
            zone: zone.to_owned(),
            me: cx.me.clone(),
            inbox_name: cx.inbox_name.clone(),
            language: cx.language.clone(),
            week_start: cx.week_start,
        }
    }
}

/// What's written.
#[derive(Debug, Serialize, Deserialize)]
struct Kept {
    context: Context,
    screens: Vec<(ScreenKey, Screen)>,
    /// The spaces of the last read of them that worked (M1): a start whose read fails still
    /// knows which lists the user only watches.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    spaces: Option<Vec<SpaceInfo>>,
    /// Who was in each list when last asked: user ids by list ([`super::Screens::were_in`]).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    people: BTreeMap<String, BTreeSet<String>>,
}

/// The kept spaces and people alone: they're taken whatever the day or the models' shape, for
/// the same user.
#[derive(Deserialize)]
struct KeptSpaces {
    context: KeptMe,
    #[serde(default)]
    spaces: Option<Vec<SpaceInfo>>,
    #[serde(default)]
    people: BTreeMap<String, BTreeSet<String>>,
}

/// Whose they are.
#[derive(Deserialize)]
struct KeptMe {
    me: Option<String>,
}

/// Whether a screen's model is kept: not a loading or missing one, nor the members dialog or
/// Delete account (their people come from the server), nor the notices (told once), nor a
/// list's link (its address holds the secret that opens the list), nor the alarms: the app acts
/// on them, and what synced while it was closed isn't in the last run's. It would take a
/// reminder that just rang off the screen as one finished, unseen, and keep the older list to
/// ring from. The widgets' tasks likewise: they would go back to the last run's. The phone has
/// its own copy of both until every record is read.
const fn keeps(screen: &Screen) -> bool {
    !matches!(
        screen,
        Screen::Loading
            | Screen::Missing
            | Screen::Members(_)
            | Screen::DeleteAccount(_)
            | Screen::Notices(_)
            | Screen::ShareLink(_)
            | Screen::Alarms(_)
            | Screen::Glance(_)
            | Screen::GlanceList(_)
            | Screen::GlancePlaces(_)
    )
}

/// The value to write for `screens`, worked out in `cx` (the zone as the start named it), and the
/// last spaces read (`None`: no read worked yet) and the `people` last known to be in the lists; `None` when there's nothing to keep.
pub(super) fn write<'a>(
    cx: &Cx,
    zone: &str,
    screens: impl IntoIterator<Item = (&'a ScreenKey, &'a Screen)>,
    spaces: Option<&[SpaceInfo]>,
    people: &BTreeMap<String, BTreeSet<String>>,
) -> Option<String> {
    let screens: Vec<(ScreenKey, Screen)> = screens
        .into_iter()
        .filter(|(_, screen)| keeps(screen))
        .filter(|(_, screen)| serde_json::to_string(screen).is_ok_and(|j| j.len() <= MAX_BYTES))
        .map(|(key, screen)| (key.clone(), without_draft(screen.clone())))
        .collect();
    if screens.is_empty() {
        return None;
    }
    serde_json::to_string(&Kept {
        context: Context::of(cx, zone),
        screens,
        spaces: spaces.map(<[SpaceInfo]>::to_vec),
        people: people.clone(),
    })
    .ok()
}

/// A task card kept carries no comment draft ([`super::comment_drafts`]): one sent since would
/// come back with it, before its read.
fn without_draft(screen: Screen) -> Screen {
    match screen {
        Screen::Task(mut t) => {
            t.draft.clear();
            Screen::Task(t)
        }
        other => other,
    }
}

/// What a start takes from the kept value: the models, when they were worked out in the
/// context of `cx` (and `zone`), and the spaces and people, when they're `cx`'s user's ([`Kept::spaces`], [`Kept::people`]).
pub(super) struct Taken {
    /// The models; none for another context.
    pub screens: Vec<(ScreenKey, Screen)>,
    /// The last good spaces; none when they weren't kept or are another user's.
    pub spaces: Option<Vec<SpaceInfo>>,
    /// Who was in the lists ([`Kept::people`]); none for another user.
    pub people: BTreeMap<String, BTreeSet<String>>,
}

/// What's kept in `value` for `cx` ([`Taken`]): read once; only when its models don't read (a
/// shape from another build) are the spaces read alone. Nothing when `value` doesn't read.
pub(super) fn read(value: &str, cx: &Cx, zone: &str) -> Taken {
    match serde_json::from_str::<Kept>(value) {
        Ok(kept) => {
            let mine = kept.context.me == cx.me;
            Taken {
                spaces: kept.spaces.filter(|_| mine),
                people: if mine { kept.people } else { BTreeMap::new() },
                // (An older build kept some that aren't any more.)
                screens: if kept.context == Context::of(cx, zone) {
                    let mut screens = kept.screens;
                    screens.retain(|(_, screen)| keeps(screen));
                    screens
                } else {
                    Vec::new()
                },
            }
        }
        Err(_) => {
            let kept = serde_json::from_str::<KeptSpaces>(value).ok();
            let (spaces, people) = kept
                .filter(|k| k.context.me == cx.me)
                .map(|k| (k.spaces, k.people))
                .unwrap_or_default();
            Taken {
                screens: Vec::new(),
                spaces,
                people,
            }
        }
    }
}
