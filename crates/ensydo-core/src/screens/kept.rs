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
}

/// The kept spaces alone: they're taken whatever the day or the models' shape, for the same user.
#[derive(Deserialize)]
struct KeptSpaces {
    context: KeptMe,
    #[serde(default)]
    spaces: Option<Vec<SpaceInfo>>,
}

/// Whose they are.
#[derive(Deserialize)]
struct KeptMe {
    me: Option<String>,
}

/// Whether a screen's model is kept: not a loading or missing one, nor the members dialog or
/// Delete account (their people come from the server), nor the notices (told once).
const fn keeps(screen: &Screen) -> bool {
    !matches!(
        screen,
        Screen::Loading
            | Screen::Missing
            | Screen::Members(_)
            | Screen::DeleteAccount(_)
            | Screen::Notices(_)
    )
}

/// The value to write for `screens`, worked out in `cx` (the zone as the start named it), and the
/// last spaces read (`None`: no read worked yet); `None` when there's nothing to keep.
pub(super) fn write<'a>(
    cx: &Cx,
    zone: &str,
    screens: impl IntoIterator<Item = (&'a ScreenKey, &'a Screen)>,
    spaces: Option<&[SpaceInfo]>,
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
/// context of `cx` (and `zone`), and the spaces, when they're `cx`'s user's ([`Kept::spaces`]).
pub(super) struct Taken {
    /// The models; none for another context.
    pub screens: Vec<(ScreenKey, Screen)>,
    /// The last good spaces; none when they weren't kept or are another user's.
    pub spaces: Option<Vec<SpaceInfo>>,
}

/// What's kept in `value` for `cx` ([`Taken`]): read once; only when its models don't read (a
/// shape from another build) are the spaces read alone. Nothing when `value` doesn't read.
pub(super) fn read(value: &str, cx: &Cx, zone: &str) -> Taken {
    match serde_json::from_str::<Kept>(value) {
        Ok(kept) => {
            let mine = kept.context.me == cx.me;
            Taken {
                spaces: kept.spaces.filter(|_| mine),
                screens: if kept.context == Context::of(cx, zone) {
                    kept.screens
                } else {
                    Vec::new()
                },
            }
        }
        Err(_) => Taken {
            screens: Vec::new(),
            spaces: serde_json::from_str::<KeptSpaces>(value)
                .ok()
                .filter(|k| k.context.me == cx.me)
                .and_then(|k| k.spaces),
        },
    }
}
