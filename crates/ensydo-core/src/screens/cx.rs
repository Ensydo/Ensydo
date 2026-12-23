//! The screens' context (the time, the zone, the user) and quick add's source off the core's thread.

use super::*;

/// Who's in each list whose people are known, user ids by list
/// ([`Screens::people_known`]); a list that isn't here: not known.
pub type ListPeople = Arc<BTreeMap<String, BTreeSet<String>>>;

impl Cx {
    /// Who task `t` is assigned to (`assigneeOf`): nobody when they're known not to be in its
    /// list any more.
    #[must_use]
    pub fn assignee_of<'a>(&self, t: &'a Obj) -> Option<&'a str> {
        let who = text(t.get("assignee")).filter(|a| !a.is_empty())?;
        let list = text(t.get("listId")).unwrap_or_default();
        (!self.left(list, who)).then_some(who)
    }

    /// Whether `user` is known not to be in `list` now (`people.ts` `formerMember`).
    #[must_use]
    pub fn left(&self, list: &str, user: &str) -> bool {
        self.people.get(list).is_some_and(|p| !p.contains(user))
    }

    /// Quick add's reading options.
    #[must_use]
    pub fn reading(&self) -> Reading {
        Reading {
            language: Some(self.language.language.clone()),
            day_first: Some(self.language.day_first),
            silent: None,
            all_date: None,
        }
    }
}

/// Quick add's preview over these lists in `cx`, or in UTC and English without one.
pub(super) fn quick_preview(
    lists: &[ListName],
    cx: Option<&Cx>,
    input: &quick_add::QuickAddInput,
) -> quick_add::QuickAddPreview {
    if let Some(cx) = cx {
        return quick_add::preview_in(lists, cx, input);
    }
    quick_add::preview_in(lists, &fallback_cx(input.now), input)
}

/// The context before a start: UTC and English at `now` (ms).
pub(super) fn fallback_cx(now: i64) -> Cx {
    #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
    let now = now as f64;
    let tz = Tz::utc();
    Cx {
        now,
        today: tz.local_date(now),
        tz,
        me: None,
        inbox_name: String::new(),
        language: Language {
            language: "en".into(),
            day_first: false,
        },
        week_start: 1,
        email: None,
        people: ListPeople::default(),
        emails: Arc::default(),
    }
}

/// A snapshot of what quick add reads ([`Screens::quick_source`]): `Send`, so a host can preview
/// on its own thread while the core works.
#[derive(Debug, Clone)]
pub struct QuickSource {
    /// The lists "~name" can name (shared, not copied)
    pub(super) lists: Arc<[ListName]>,
    pub(super) cx: Option<Cx>,
}

impl QuickSource {
    /// Quick add's preview, as [`Screens::quick_add`] would give it.
    #[must_use]
    pub fn preview(&self, input: &quick_add::QuickAddInput) -> quick_add::QuickAddPreview {
        quick_preview(&self.lists, self.cx.as_ref(), input)
    }

    /// A typed date's reading, as [`Screens::when_text`] would give it.
    #[must_use]
    pub fn when_text(&self, input: &when_text::WhenTextInput) -> Option<when_text::WhenReading> {
        match &self.cx {
            Some(cx) => when_text::reading(cx, input),
            None => when_text::reading(&fallback_cx(input.now), input),
        }
    }

    /// The When picker's "Other…" reminder, as [`Screens::reminder_other`] would give it.
    #[must_use]
    pub fn reminder_other(
        &self,
        input: &reminder_other::OtherInput,
    ) -> reminder_other::OtherReminder {
        match &self.cx {
            Some(cx) => reminder_other::other(cx, input),
            None => reminder_other::other(&fallback_cx(input.now), input),
        }
    }
}
