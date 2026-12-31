//! The screens' state between events: reading records, working the shown screens out again,
//! what changed for whom.

use super::*;

/// The tasks a read of changed records touched, each as it was and as it is now, and their
/// parents and those whose subtasks changed (their rows count them): a shown screen none of them concerns keeps its
/// model. Only made when nothing else changed (`touched`).
#[derive(Debug, Default)]
pub(super) struct Touched {
    pub(super) tasks: Vec<Obj>,
    /// The tasks read, each once
    pub(super) read: Vec<Change>,
}

/// A task read, as it was and as it is now (`None`: it wasn't one, or isn't any more).
#[derive(Debug)]
pub(super) struct Change {
    pub(super) was: Option<Obj>,
    pub(super) now: Option<Obj>,
}

/// What a read of changed records (`before`: each as the view had it, `None` when it wasn't a
/// task) touched, when it touched tasks alone; `None` when it touched more (a list, a habit, the
/// settings, a task's derived fields through another record…): every screen is worked out again.
pub(super) fn touched(
    delta: &ViewDelta,
    before: BTreeMap<String, Option<Obj>>,
    view: &ViewData,
) -> Option<Touched> {
    // (`trashed_tasks` is the Trash's alone: its tasks are touched, in the trash as they were or are.)
    if !delta.is_tasks_alone() {
        return None;
    }
    let mut tasks: Vec<Obj> = Vec::new();
    let mut changes: Vec<Change> = Vec::new();
    for (id, was) in before {
        let now = view.tasks.get(&id);
        if was.is_none() && now.is_none() {
            return None;
        }
        tasks.extend(was.clone());
        tasks.extend(now.cloned());
        changes.push(Change {
            was,
            now: now.cloned(),
        });
    }
    let list_of = |t: &Obj| {
        t.get("listId")
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned)
    };
    let lists: BTreeSet<String> = tasks.iter().filter_map(list_of).collect();
    let read = |id: &str| {
        tasks
            .iter()
            .any(|t| t.get("id").and_then(serde_json::Value::as_str) == Some(id))
    };
    if delta.tasks.iter().any(|c| !read(&c.id)) || !delta.lists.is_subset(&lists) {
        return None;
    }
    // A row counts its subtasks (open and done): the parents of the tasks touched, as they are.
    let parents: BTreeSet<&str> = tasks
        .iter()
        .filter_map(|t| t.get("parent").and_then(serde_json::Value::as_str))
        .collect();
    let mut more: Vec<Obj> = parents
        .into_iter()
        .filter_map(|p| view.tasks.get(p).cloned())
        .collect();
    for parent in &delta.subtasks {
        more.push(view.tasks.get(parent)?.clone());
    }
    tasks.extend(more);
    Some(Touched {
        tasks,
        read: changes,
    })
}

/// How many of the calendar's pages keep what they picked from the lists while they aren't shown:
/// the month's and the days' own, each with the page before and after it.
const KEPT_PAGES: usize = 6;

impl Screens {
    /// Whether the screens were started for an account (the shell's `Start` named the user).
    pub(crate) fn started_for_account(&self) -> bool {
        self.cx.as_ref().is_some_and(|c| c.me.is_some())
    }

    /// Whether this is the app in front for an account: the Invitations screen is shown (the
    /// app's own window shows it while signed in; a background or reminder core starts the
    /// screens but shows no such screen).
    pub(crate) fn in_front_for_account(&self) -> bool {
        self.started_for_account() && self.shown.contains_key(&ScreenKey::Invitations)
    }

    /// The model of a shown screen.
    #[must_use]
    pub fn screen(&self, key: &ScreenKey) -> Option<&Screen> {
        self.shown.get(key)
    }

    /// The models of what's shown, by key.
    #[must_use]
    pub fn shown(&self) -> &BTreeMap<ScreenKey, Screen> {
        &self.shown
    }

    /// How many times [`Screens::shell_json`] wrote a long screen ([`window::is_long`]: a list,
    /// a view, Upcoming, an area, Today, Notes) out whole, for a shell that gave it no window:
    /// what grows with the account (zQK6zDIE). A shell reads it to see which screens it still
    /// reads whole.
    #[must_use]
    pub fn whole_reads(&self) -> u64 {
        self.whole_reads.get()
    }

    /// Shown screen `key`'s model as the shell reads it, as JSON: a long screen's head and the
    /// window the shell asked for ([`Event::Window`], [`window`]); else the whole model.
    ///
    /// # Errors
    /// When it can't be written (it always can: plain values).
    pub fn shell_json(&self, key: &ScreenKey) -> Option<serde_json::Result<String>> {
        let model = self.shown.get(key)?;
        let json = self
            .windows
            .get(key)
            .and_then(|&at| window::json(model, at))
            .or_else(|| {
                if window::is_long(model) {
                    self.whole_reads
                        .set(self.whole_reads.get().saturating_add(1));
                }
                Some(serde_json::to_string(model))
            })?;
        let keys = row_people::keys(model);
        let json = match self.cx.as_ref().filter(|_| !keys.is_empty()) {
            Some(cx) => json.and_then(|json| {
                let v = self.builder.view();
                let (json, said) = row_people::with_people(
                    json,
                    keys,
                    v,
                    cx,
                    self.loaded,
                    || self.own_profile(v, cx),
                    &|list, user| self.gone_from(list, user),
                )?;
                let mut all = self.row_people.borrow_mut();
                match said {
                    Some(s) => all.insert(key.clone(), s),
                    None => all.remove(key),
                };
                Ok(json)
            }),
            None => json,
        };
        #[cfg(feature = "markdown")]
        let json = json.and_then(|json| {
            title_links::with_linked_tasks(
                json,
                self.server.as_deref(),
                self.builder.view(),
                &mut self.link_index.borrow_mut(),
            )
            .map(|(json, linked)| {
                let mut all = self.linked.borrow_mut();
                match linked {
                    Some(l) => all.insert(key.clone(), l),
                    None => all.remove(key),
                };
                json
            })
        });
        Some(json)
    }

    /// The context, once started.
    #[must_use]
    pub fn cx(&self) -> Option<&Cx> {
        self.cx.as_ref()
    }

    /// The view the screens are worked out of.
    #[must_use]
    pub fn view(&self) -> &ViewData {
        self.builder.view()
    }

    /// The routine that was `id` when the shell drew it: another ID once the user moved it.
    #[must_use]
    pub fn routine_here(&self, id: &str) -> String {
        let me = self.cx.as_ref().and_then(|cx| cx.me.as_deref());
        me.map_or(id, |me| self.builder.habit_here(id, me))
            .to_owned()
    }

    /// Every record was read for the current start.
    #[must_use]
    pub fn is_loaded(&self) -> bool {
        self.loaded
    }

    /// Quick add's preview, in the started context (UTC and English before a start).
    #[must_use]
    pub fn quick_add(&self, input: &quick_add::QuickAddInput) -> quick_add::QuickAddPreview {
        quick_preview(&self.targets, self.cx.as_ref(), input)
    }

    /// What a date typed into the When picker reads as (`when_text`), in the started context (UTC
    /// and English before a start); `None` while it isn't all date.
    #[must_use]
    pub fn when_text(&self, input: &when_text::WhenTextInput) -> Option<when_text::WhenReading> {
        when_text::reading(&self.cx_at(input.now), input)
    }

    /// The When picker's "Other…" reminder (`reminder_other`), in the started context.
    #[must_use]
    pub fn reminder_other(
        &self,
        input: &reminder_other::OtherInput,
    ) -> reminder_other::OtherReminder {
        reminder_other::other(&self.cx_at(input.now), input)
    }

    /// A new task's card before it's added (`draft_card`): its picks after a tap, and the card
    /// that shows them, in the started context.
    #[must_use]
    pub fn draft_card(&self, input: draft_card::DraftInput) -> draft_card::DraftCard {
        let cx = self.cx_at(input.now);
        let mut draft = draft_card::build(self.view(), &cx, input);
        draft
            .card
            .name_me(self.own_profile(self.view(), &cx).as_ref(), &cx);
        draft.card.color_tags(self.settings_fields());
        draft
    }

    /// Task `input.id` as a calendar app takes it (`task_calendar`), in the started context;
    /// none for a task that isn't there or has no date.
    #[must_use]
    pub fn task_calendar(
        &self,
        input: &task_calendar::CalendarInput,
    ) -> Option<task_calendar::TaskCalendar> {
        let fallback;
        let cx = if let Some(cx) = self.cx.as_ref() {
            cx
        } else {
            fallback = fallback_cx(0);
            &fallback
        };
        task_calendar::build(self.view(), cx, input)
    }

    /// The saved filter editor for `input` (`filter_editor`); none for a filter that isn't there.
    #[must_use]
    pub fn filter_editor(
        &self,
        input: filter_editor::FilterInput,
    ) -> Option<filter_editor::Editor> {
        filter_editor::editor(self.view(), &self.known_tags(), input)
    }

    /// Every tag in use with its colour, kept until a task's tags or the settings change.
    pub(super) fn known_tags(&self) -> std::rc::Rc<Vec<settings::TagRow>> {
        std::rc::Rc::clone(self.tags.borrow_mut().get_or_insert_with(|| {
            std::rc::Rc::new(settings::tag_rows(self.view(), self.settings_fields()))
        }))
    }

    /// The routine editor for `input` (`routine_editor`), in the started context; none for a
    /// routine that isn't there or that the user only watches.
    #[must_use]
    pub fn routine_editor(
        &self,
        input: routine_editor::EditorInput,
    ) -> Option<routine_editor::Editor> {
        let fallback;
        let cx = if let Some(cx) = self.cx.as_ref() {
            cx
        } else {
            fallback = fallback_cx(0);
            &fallback
        };
        routine_editor::editor(self.view(), cx, &|list| self.list_members(list), input)
    }

    /// What quick add reads, as a value another thread can keep: the lists it can name (shared,
    /// not copied) and the context. A host previews keystrokes with it without waiting for the
    /// core.
    #[must_use]
    pub fn quick_source(&self) -> QuickSource {
        QuickSource {
            lists: Arc::clone(&self.targets),
            cx: self.cx.clone(),
        }
    }

    /// A list's people as the screens know them (`None` while not known).
    pub(crate) fn list_members(&self, list: &str) -> Option<&members::People> {
        self.people.get(list)?.data.as_ref()
    }

    /// Whether `user` is known not to be in `list` now ([`Cx::left`]).
    pub(super) fn gone_from(&self, list: &str, user: &str) -> bool {
        self.cx.as_ref().is_some_and(|cx| cx.left(list, user))
    }

    /// Who's in each list of the last pull, where that's known: as `assigneeOf` nobody is in a
    /// list no longer shared.
    fn people_known(&self) -> BTreeMap<String, BTreeSet<String>> {
        let me = self.cx.as_ref().and_then(|cx| cx.me.as_ref());
        let of = |space: &ensydo_types::protocol::SpaceInfo| {
            let list = &space.id;
            let mut all = if space.members < 2 {
                BTreeSet::new()
            } else {
                let were = self.were_in.get(list)?;
                if u32::try_from(were.len()) != Ok(space.members) {
                    return None;
                }
                were.iter().chain(me).cloned().collect()
            };
            // (Just asked, for the assign menu say, and newer than the spaces of the last pull.)
            let fresh = self.people.get(list).filter(|p| !p.stale);
            if let Some(data) = fresh.and_then(|p| p.data.as_ref())
                && !self.asking.contains(list)
            {
                all.extend(data.members.iter().map(|m| m.id.clone()));
            }
            Some((list.clone(), all))
        };
        self.spaces.iter().filter_map(of).collect()
    }

    /// Brings [`Cx::people`] and [`Cx::emails`] up to what's known now; whether they changed.
    /// After any change to what [`Self::people_known`] reads, or to [`Screens::emails`].
    pub(super) fn know_people(&mut self) -> bool {
        let now = self.people_known();
        let Some(cx) = self.cx.as_mut() else {
            return false;
        };
        let mut changed = false;
        if *cx.people != now {
            cx.people = Arc::new(now);
            changed = true;
        }
        if *cx.emails != self.emails {
            cx.emails = Arc::new(self.emails.clone());
            changed = true;
        }
        changed
    }

    /// A list's people for turns (`listPeople`), `None` while not known.
    pub(crate) fn list_people(&self, list: &str) -> Option<Vec<String>> {
        let data = self.people.get(list)?.data.as_ref()?;
        let me = self.cx.as_ref().and_then(|cx| cx.me.as_deref());
        routines::list_people(&data.members, me)
    }

    /// The Share sheet asked for, worked out as it would be shown (shown or not), with who each
    /// person is; `None` before a start or for a routine that isn't there.
    pub(crate) fn routine_share(
        &self,
        asked: &routine_share::Asked<'_>,
    ) -> Option<routine_share::Worked> {
        let cx = self.cx.as_ref()?;
        let members = |list: &str| self.people.get(list)?.data.as_ref();
        let failed = |list: &str| self.people.get(list).is_some_and(|p| p.failed);
        let known = routine_share::Known {
            spaces: &self.spaces,
            people: &members,
            failed: &failed,
        };
        routine_share::work_out(self.builder.view(), cx, asked, &known)
    }

    /// The server's address ([`super::Event::Start`]).
    pub(crate) fn server(&self) -> Option<&str> {
        self.server.as_deref()
    }

    /// The spaces the user is in as of the last pull.
    pub(crate) fn spaces(&self) -> &[ensydo_types::protocol::SpaceInfo] {
        &self.spaces
    }

    /// Routine `h` may be one the user only watches without the screens knowing: the last read
    /// of the spaces failed and its list isn't among the spaces known. With a good copy of them
    /// ([`Self::spaces_good`]) such a list is the user's own only when it was made on this device
    /// and never reached the server (its list record's `seq` is 0: the kernel's `push_targets`
    /// takes such a space as `fresh`); one with a record from the server may have been shared
    /// with the user since, as a viewer, so it isn't known. Writes on it are refused until a
    /// read works ([`Self::retry_spaces`]); the user's own routines, in no list, never are.
    /// (The list record alone is looked at, not every record of its space, so a tap walks no
    /// space: a list shared with the user came with its list record from the server.)
    ///
    /// A window this lets through: the engine's `restart` (the server's database went back in
    /// time) sets every local record to `seq` 0, `synced` cleared too, until the pull after it
    /// merges the server's versions back in. A list shared with the user since the good copy,
    /// read in that window while the spaces can't be read, counts as made here; the kernel's
    /// `push_targets` takes it as `fresh` too then. `synced` can't tell them apart (`restart`
    /// clears it as well), so it isn't looked at; the window ends with that pull.
    pub(crate) fn watch_unknown(&self, h: &Obj) -> bool {
        if !self.spaces_failed {
            return false;
        }
        let Some(list) = h
            .get("listId")
            .and_then(serde_json::Value::as_str)
            .filter(|l| !l.is_empty())
        else {
            return false;
        };
        if self.spaces.iter().any(|s| s.id == list) {
            return false;
        }
        let made_here = self.revs.get(list).is_some_and(|&(_, seq)| seq == 0);
        !(self.spaces_good && made_here)
    }

    /// What Make a task writes for calendar event `key`: the Inbox and the new task's values
    /// ([`super::calendar_event::task_of`]).
    pub(crate) fn event_task(
        &self,
        now: i64,
        key: &str,
        untitled: &str,
    ) -> Option<(String, serde_json::Map<String, serde_json::Value>)> {
        let cx = self.cx_at(now);
        calendar_event::task_of(&self.calendars, self.view(), &cx, key, untitled)
    }

    /// The started context, or before a start UTC and English at `now` (ms).
    pub(crate) fn cx_at(&self, now: i64) -> std::borrow::Cow<'_, Cx> {
        self.cx.as_ref().map_or_else(
            || std::borrow::Cow::Owned(fallback_cx(now)),
            std::borrow::Cow::Borrowed,
        )
    }

    /// The settings record's fields: the first by id, as the web keeps the first it read.
    pub(super) fn settings_fields(&self) -> Option<&serde_json::Map<String, serde_json::Value>> {
        self.settings_ids
            .iter()
            .find_map(|id| self.builder.get(id))
            .and_then(|r| r.payload.as_ref())
            .and_then(|p| p.get("fields"))
            .and_then(serde_json::Value::as_object)
    }

    /// A tag's view's colour from the settings record ([`settings::tag_color`]); none for
    /// another view.
    pub(super) fn tag_color_of(&self, view: &views::ViewKind) -> Option<settings::TagColor> {
        match view {
            views::ViewKind::Tag { tag } => Some(settings::tag_color(self.settings_fields(), tag)),
            _ => None,
        }
    }

    /// Sets the week's first day as `format.svelte.ts` `weekStartsOn`: the settings record's
    /// `weekStart` ("mon", "sun"), else ("auto") the shell's. A change picks every list again.
    pub(super) fn follow_week_start(&mut self) {
        let week_start = match self
            .settings_fields()
            .and_then(|f| f.get("weekStart"))
            .and_then(serde_json::Value::as_str)
        {
            Some("sun") => 0,
            Some("mon") => 1,
            _ => self.shell_week_start,
        };
        if let Some(cx) = self.cx.as_mut().filter(|cx| cx.week_start != week_start) {
            cx.week_start = week_start;
            self.today_picked = None;
            self.view_picked = None;
        }
    }

    /// Works out every shown screen again; tells the shell those that changed.
    pub(super) fn refresh(&mut self, fx: &mut Effects<'_>) {
        self.refresh_telling(fx, BTreeSet::new(), None);
    }

    /// [`Screens::refresh`], telling `also` (shown keys) whether or not they changed; with
    /// `touched`, only the screens it concerns.
    pub(super) fn refresh_telling(
        &mut self,
        fx: &mut Effects<'_>,
        also: BTreeSet<ScreenKey>,
        touched: Option<&Touched>,
    ) {
        self.follow_week_start();
        // A task's tags changed (or more than tasks did): the tag sheet's tags are read again.
        if touched.is_none_or(|t| t.tasks.iter().any(tag_picker::tagged)) {
            self.tags.borrow_mut().take();
        }
        if self.shown.keys().any(ScreenKey::keeps_today_picks) {
            self.pick_today();
        }
        self.pick_views(None);
        let keys: Vec<ScreenKey> = self.shown.keys().cloned().collect();
        let mut changed: Vec<ScreenKey> = also
            .into_iter()
            .filter(|k| self.shown.contains_key(k))
            .collect();
        let held_touched = touched.is_some_and(|t| {
            self.held.as_deref().is_some_and(|h| {
                t.tasks
                    .iter()
                    .any(|o| o.get("id").and_then(serde_json::Value::as_str) == Some(h))
            })
        });
        for key in keys {
            // A change to the task held reaches the views holding it even once it no longer
            // belongs there, and isn't patched in: worked out again, it's kept where it was.
            let holds = held_touched && held::holds(&key);
            if !holds && touched.is_some_and(|t| !self.concerns(&key, t)) {
                continue;
            }
            let patched = touched.filter(|_| !holds).map(|t| self.patch(&key, t));
            if let Some(list_patch::Patched::Done(told)) = patched {
                if told && !changed.contains(&key) {
                    changed.push(key);
                }
                continue;
            }
            let moved = self.work_out(&key);
            // (A patch that gave up may have left the model half done: told all the same.)
            if (moved || patched == Some(list_patch::Patched::Spoiled)) && !changed.contains(&key) {
                changed.push(key);
            }
        }
        #[cfg(feature = "markdown")]
        for (key, linked) in self.linked.borrow().iter() {
            if self.shown.contains_key(key)
                && !changed.contains(key)
                && touched.is_none_or(|t| linked.touched_by(&t.tasks))
            {
                changed.push(key.clone());
            }
        }
        // (Tasks alone change no profile.)
        if touched.is_none() {
            for key in self.people_old() {
                if !changed.contains(&key) {
                    changed.push(key);
                }
            }
        }
        if !changed.is_empty() {
            fx.tell(Effect::Screens { changed });
        }
    }

    /// The shown screens that say of their rows' people what no longer holds ([`row_people`]).
    pub(super) fn people_old(&self) -> Vec<ScreenKey> {
        let all = self.row_people.borrow();
        let Some(cx) = self.cx.as_ref().filter(|_| !all.is_empty()) else {
            return Vec::new();
        };
        let v = self.builder.view();
        let own = self.own_profile(v, cx);
        let gone = |list: &str, user: &str| self.gone_from(list, user);
        all.iter()
            .filter(|(key, said)| {
                self.shown.contains_key(key) && said.is_old(v, cx, own.as_ref(), &gone)
            })
            .map(|(key, _)| key.clone())
            .collect()
    }

    /// Works out only the shown screens `keys` again, for a change that isn't the records' (the
    /// card closed, a list's people came): the others would be as they are. Tells those that
    /// changed, and `also` (shown keys) whether or not they did.
    pub(super) fn refresh_only(
        &mut self,
        fx: &mut Effects<'_>,
        also: BTreeSet<ScreenKey>,
        keys: Vec<ScreenKey>,
    ) {
        let mut changed: BTreeSet<ScreenKey> = also;
        changed.retain(|k| self.shown.contains_key(k));
        for key in keys {
            if self.shown.contains_key(&key) && self.work_out(&key) {
                changed.insert(key);
            }
        }
        if !changed.is_empty() {
            fx.tell(Effect::Screens {
                changed: changed.into_iter().collect(),
            });
        }
    }

    /// Works out shown screen `key` again, the task held kept in it ([`held`]); whether its model
    /// changed.
    fn work_out(&mut self, key: &ScreenKey) -> bool {
        let mut next = self.compute(key);
        let mut put = false;
        if let (Some(id), Some(cx)) = (&self.held, self.cx.as_ref().filter(|_| self.loaded)) {
            let v = self.builder.view();
            let rows = row::Rows::kept(v, &cx.today, cx.me.as_deref(), &self.spaces, &self.rows);
            put = held::apply(
                self.shown.get(key),
                &mut next,
                id,
                v,
                &rows,
                &cx.today,
                cx.me.as_deref(),
            );
        }
        if put {
            self.held_in.insert(key.clone());
        } else {
            self.held_in.remove(key);
        }
        self.tally(key);
        if self.shown.get(key) == Some(&next) {
            return false;
        }
        self.shown.insert(key.clone(), next);
        true
    }

    /// Browse's model, for Browse and the bar's places: kept until something it shows changes
    /// ([`Screens::rebuild`], the spaces, another start or day), as working it out walks every
    /// open task.
    pub(super) fn browse(&self, v: &ViewData, cx: &Cx) -> std::rc::Rc<browse::Browse> {
        let mut kept = self.browse.borrow_mut();
        if let Some((generation, day, model)) = &*kept
            && *generation == self.generation
            && *day == cx.today
        {
            return std::rc::Rc::clone(model);
        }
        let model = std::rc::Rc::new(browse::build_with(v, cx, &self.spaces));
        *kept = Some((
            self.generation,
            cx.today.clone(),
            std::rc::Rc::clone(&model),
        ));
        model
    }

    /// The runs of days shown worked out again (Plan mode turned on or off: they say, or stop
    /// saying, when today's free stretches move), told when they changed.
    pub(super) fn refresh_days(&mut self, fx: &mut Effects<'_>) {
        if self.cx.is_none() || !self.loaded {
            return;
        }
        let keys: Vec<ScreenKey> = self
            .shown
            .keys()
            .filter(|k| matches!(k, ScreenKey::CalendarDays { .. }))
            .cloned()
            .collect();
        self.refresh_only(fx, BTreeSet::new(), keys);
    }
    /// Works out again the calendar's layers while they're shown: how long ago the calendars were
    /// updated moves with the clock.
    pub(super) fn refresh_layers(&mut self, fx: &mut Effects<'_>) {
        if self.cx.is_none() || !self.loaded || !self.shown.contains_key(&ScreenKey::CalendarLayers)
        {
            return;
        }
        self.refresh_only(fx, BTreeSet::new(), vec![ScreenKey::CalendarLayers]);
    }
    /// Works out again only the events of shown Today, Upcoming (as lists or boards) and Browse's tiles (an event ended, nothing else
    /// moved), telling those that changed; their tasks are kept as they are.
    pub(super) fn refresh_events(&mut self, fx: &mut Effects<'_>) {
        let Some(cx) = self.cx.as_ref() else {
            return;
        };
        let view = self.builder.view();
        let mut changed = Vec::new();
        let mut today = None;
        let mut week = None;
        for (key, screen) in &mut self.shown {
            match screen {
                Screen::Today(t) => {
                    let events =
                        today.get_or_insert_with(|| calendars::today(&self.calendars, view, cx));
                    if t.events != *events {
                        t.events = events.clone();
                        changed.push(key.clone());
                    }
                }
                Screen::Upcoming(u) => {
                    let events =
                        week.get_or_insert_with(|| calendars::upcoming(&self.calendars, view, cx));
                    let had = u.events.clone();
                    upcoming::set_events(u, events.clone());
                    if u.events != had {
                        changed.push(key.clone());
                    }
                }
                Screen::SmartBoard(b) => {
                    if let Some(had) = &mut b.day_events {
                        let events = today
                            .get_or_insert_with(|| calendars::today(&self.calendars, view, cx));
                        if had != events {
                            had.clone_from(events);
                            changed.push(key.clone());
                        }
                    }
                    if let Some(had) = &mut b.week_events {
                        let events = week
                            .get_or_insert_with(|| calendars::upcoming(&self.calendars, view, cx));
                        if had != events {
                            had.clone_from(events);
                            changed.push(key.clone());
                        }
                    }
                }
                Screen::Tiles(t) => {
                    let next = calendars::next_today(&self.calendars, view, cx);
                    if t.next != next {
                        t.next_change_at = tiles::change_at(next.as_ref(), cx);
                        t.next = next;
                        changed.push(key.clone());
                    }
                }
                _ => {}
            }
        }
        if !changed.is_empty() {
            fx.tell(Effect::Screens { changed });
        }
    }

    /// Patches shown screen `key`'s model with what `touched` touched ([`list_patch`],
    /// [`views_patch`], [`upcoming_patch`], [`list_progress::patch`]).
    pub(super) fn patch(&mut self, key: &ScreenKey, touched: &Touched) -> list_patch::Patched {
        let Some(cx) = self.cx.as_ref().filter(|_| self.loaded) else {
            return list_patch::Patched::Not;
        };
        if let Some(Screen::ListProgress(model)) = self.shown.get_mut(key) {
            let told = list_progress::patch(model, &touched.tasks, self.builder.view());
            return list_patch::Patched::Done(told);
        }
        // A filtered view is laid out again on each change: a task changed may match or stop to.
        if let ScreenKey::View { look, .. } | ScreenKey::Upcoming { look } = key
            && look.filter.as_ref().is_some_and(|f| !f.is_empty())
        {
            return list_patch::Patched::Not;
        }
        if let Some(picker @ (Picker::View(_) | Picker::Upcoming)) = Picker::of(key) {
            let view = self.builder.view();
            let current = self.view_picked.as_ref().is_some_and(|(generation, day)| {
                *generation == self.generation && *day == cx.today
            });
            let picks = picks_in(&self.view_picks, current, &picker, view, cx);
            let picks: Vec<&views::ViewPicks> = picks.iter().map(AsRef::as_ref).collect();
            let rows = row::Rows::kept(view, &cx.today, cx.me.as_deref(), &self.spaces, &self.rows);
            return match self.shown.get_mut(key) {
                Some(Screen::View(model)) => {
                    views_patch::patch(model, touched, &picks, &rows, view, cx)
                }
                Some(Screen::Upcoming(model)) => {
                    upcoming_patch::patch(model, touched, &picks, &rows, view, cx)
                }
                _ => list_patch::Patched::Not,
            };
        }
        let (Some(mut tally), Some(Screen::List(model))) =
            (self.tallies.remove(key), self.shown.get_mut(key))
        else {
            return list_patch::Patched::Not;
        };
        let view = self.builder.view();
        let rows = row::Rows::kept(view, &cx.today, cx.me.as_deref(), &self.spaces, &self.rows);
        let patched = list_patch::patch(model, &mut tally, &touched.tasks, &rows, view);
        // (Else the list is laid out again, and tallied with it.)
        if let list_patch::Patched::Done(told) = patched {
            tally.count(&touched.read, view, &model.id);
            if told {
                // The chips count the list's tasks: their tags, people and kinds may have changed.
                model.filters = list::filters_unfiltered(view, cx, &model.id, &tally.chips);
            }
            self.tallies.insert(key.clone(), tally);
        }
        patched
    }

    /// Keeps what patching `key`'s model needs, as it was just worked out.
    pub(super) fn tally(&mut self, key: &ScreenKey) {
        let tally = match key {
            // A filtered list is laid out again on each change (the filter picks among its tasks).
            ScreenKey::List { id, look } if self.loaded && look.filter.is_none() => {
                list_patch::tally(self.builder.view(), id)
            }
            _ => None,
        };
        match tally {
            Some(t) => self.tallies.insert(key.clone(), t),
            None => self.tallies.remove(key),
        };
    }

    /// Brings [`Screens::today_picks`] up to the view: the lists not picked yet (all of them on a
    /// new start or day).
    pub(super) fn pick_today(&mut self) {
        let Some(cx) = self.cx.as_ref().filter(|_| self.loaded) else {
            return;
        };
        let stamp = (self.generation, cx.today.clone());
        if self.today_picked.as_ref() != Some(&stamp) {
            self.today_picks.clear();
            self.today_picked = Some(stamp);
        }
        let view = self.builder.view();
        for id in &view.lists {
            if !self.today_picks.contains_key(id) {
                self.today_picks
                    .insert(id.clone(), today::picks_of(view, cx, id));
            }
        }
    }

    /// What `picker` takes from each shown list: picked by `refresh_telling` beforehand (as
    /// Today's), else (another start or day: shown again) picked here.
    pub(super) fn picks<'a>(
        &'a self,
        picker: &Picker,
        v: &ViewData,
        cx: &Cx,
    ) -> Vec<std::borrow::Cow<'a, views::ViewPicks>> {
        let current = self
            .view_picked
            .as_ref()
            .is_some_and(|(generation, day)| *generation == self.generation && *day == cx.today);
        picks_in(&self.view_picks, current, picker, v, cx)
    }

    /// Brings [`Screens::view_picks`] up to the view for the shown views and Upcoming, and
    /// `opening` (a screen about to be shown), as [`Screens::pick_today`]; forgets those of
    /// screens not shown, but Upcoming's: a tab, opened again and again. The calendar's are that
    /// tab's too, with the pages beside the one seen: kept until there are more than
    /// [`KEPT_PAGES`] (days gone through).
    pub(super) fn pick_views(&mut self, opening: Option<Picker>) {
        let Some(cx) = self.cx.as_ref().filter(|_| self.loaded) else {
            return;
        };
        let stamp = (self.generation, cx.today.clone());
        if self.view_picked.as_ref() != Some(&stamp) {
            self.view_picks.clear();
            self.view_picked = Some(stamp);
        }
        let mut pickers: BTreeSet<Picker> = self.shown.keys().filter_map(Picker::of).collect();
        pickers.extend(opening);
        let pages = |p: &Picker| matches!(p, Picker::Calendar(_) | Picker::CalendarDays(..));
        let kept: BTreeSet<&Picker> = self
            .view_picks
            .keys()
            .map(|(p, _)| p)
            .chain(&pickers)
            .filter(|p| pages(p))
            .collect();
        let few = kept.len() <= KEPT_PAGES;
        self.view_picks
            .retain(|(p, _), _| *p == Picker::Upcoming || (few && pages(p)) || pickers.contains(p));
        let view = self.builder.view();
        for picker in pickers {
            for id in &view.lists {
                self.view_picks
                    .entry((picker.clone(), id.clone()))
                    .or_insert_with(|| picker.picks_of(view, cx, id));
            }
        }
    }

    /// The lists [`people`] keeps the people of.
    pub(super) fn wanted_people(&self) -> BTreeSet<String> {
        self.unnamed_in
            .borrow_mut()
            .retain(|key, _| self.shown.contains_key(key));
        let mut out = self.wanted_by(&self.shown.keys().collect::<Vec<_>>());
        out.extend(self.assigned_in.iter().cloned());
        out
    }

    /// Works out [`Screens::assigned_in`] from every task: once they and the spaces were read,
    /// and when more than tasks changed (someone joined or left). A change to tasks adds only
    /// theirs ([`Screens::assigned_now`]).
    pub(super) fn find_assigned(&mut self) {
        if !self.loaded || !self.spaces_read {
            return;
        }
        self.assigned_in = self.assigned_among(self.builder.view().tasks.values());
    }

    /// Adds the lists of the changed `tasks` to [`Screens::assigned_in`].
    fn assigned_now(&mut self, tasks: &[Obj]) {
        let more = self.assigned_among(tasks);
        self.assigned_in.extend(more);
    }

    /// The shared lists of those `tasks` that are assigned to someone else.
    fn assigned_among<'a>(&self, tasks: impl IntoIterator<Item = &'a Obj>) -> BTreeSet<String> {
        let me = self.cx.as_ref().and_then(|cx| cx.me.as_deref());
        let shared = self.shared_spaces();
        let mut out = BTreeSet::new();
        if shared.is_empty() {
            return out;
        }
        for t in tasks {
            let who = text(t.get("assignee")).filter(|a| !a.is_empty() && Some(*a) != me);
            let list = text(t.get("listId")).filter(|l| who.is_some() && shared.contains(*l));
            if let Some(list) = list.filter(|l| !out.contains(*l)) {
                out.insert(list.to_owned());
            }
        }
        out
    }

    /// The lists whose people screens `keys` read.
    pub(super) fn wanted_by(&self, keys: &[&ScreenKey]) -> BTreeSet<String> {
        let mut out = wanted_people(keys, self.cx.as_ref(), self.builder.view(), &self.spaces);
        // The news screens: the lists in which they'd call someone "Someone".
        let unnamed = self.unnamed_in.borrow();
        for key in keys {
            if let Some(lists) = unnamed.get(*key) {
                out.extend(lists.iter().cloned());
            }
        }
        out
    }

    /// Keeps the calendars in step with the records and the clock (once every record was read);
    /// whether what the screens show changed.
    pub(super) fn calendars_step(&mut self, fx: &mut Effects<'_>) -> bool {
        let Some(cx) = self.cx.as_ref().filter(|_| self.loaded) else {
            return false;
        };
        calendars::step(&mut self.calendars, self.builder.view(), cx, fx)
    }

    /// Brings the view up to the records: the kernel patches it with what changed since. With
    /// `before` (the records read, as the view had them), what they touched when that was tasks
    /// alone.
    pub(super) fn rebuild(
        &mut self,
        before: Option<BTreeMap<String, Option<Obj>>>,
    ) -> Option<Touched> {
        let cx = self.cx.as_ref()?;
        // (6p0xZrPZ) The lists this user only watches (a viewer) and their owners: their
        // routines show, not to do (the web's `data.svelte.ts` `#watched`).
        let watched: IndexMap<String, Option<String>> = self
            .spaces
            .iter()
            .filter(|s| {
                s.kind == ensydo_types::protocol::SpaceKind::List
                    && s.role == ensydo_types::protocol::SpaceRole::Viewer
            })
            .map(|s| (s.id.clone(), s.owner.clone()))
            .collect();
        let guess = self.builder.personal_guess().map(str::to_owned);
        let delta = self.builder.update(&ViewOptions {
            inbox_name: &cx.inbox_name,
            me: cx.me.as_deref().or(guess.as_deref()),
            watched: &watched,
            owners: &ListOwners::of(&self.spaces),
        });
        #[cfg(feature = "markdown")]
        title_links::follow(
            self.link_index.get_mut(),
            before.as_ref().filter(|_| !delta.full),
            self.builder.view(),
        );
        let touched = before.and_then(|b| touched(&delta, b, self.builder.view()));
        // Browse stays while no task it counts changed.
        if !matches!((&touched, self.cx.as_ref()), (Some(t), Some(cx))
            if !t.tasks.iter().any(|t| browse::concerns(cx, t)))
        {
            self.browse.get_mut().take();
        }
        // The rows of what changed are made again; all of them when more than tasks changed.
        match &touched {
            Some(t) => self.rows.get_mut().forget(
                t.tasks
                    .iter()
                    .filter_map(|t| t.get("id").and_then(serde_json::Value::as_str)),
            ),
            None => self.rows.get_mut().clear(),
        }
        if delta.full {
            self.today_picks.clear();
        }
        // A list's picks stay while what changed in it is no task Today can pick (as it was or is
        // now): the others keep their order.
        let forget: BTreeSet<String> = match (&touched, self.cx.as_ref()) {
            (Some(t), Some(cx)) => t
                .tasks
                .iter()
                .filter(|t| today::concerns(cx, t))
                .filter_map(|t| t.get("listId").and_then(serde_json::Value::as_str))
                .map(str::to_owned)
                .collect(),
            _ => delta
                .lists
                .iter()
                .chain(
                    delta
                        .tasks
                        .iter()
                        .flat_map(|c| [&c.before, &c.after])
                        .flatten()
                        .map(|t| &t.list_id),
                )
                .cloned()
                .collect(),
        };
        for list in &forget {
            self.today_picks.remove(list);
        }
        // A view's and Upcoming's, the same by what they concern; a filter's rules changing, all.
        match (&touched, self.cx.as_ref()) {
            _ if delta.full || delta.filters => self.view_picks.clear(),
            (Some(t), Some(cx)) => {
                let view = self.builder.view();
                self.view_picks.retain(|(picker, list), picks| {
                    let ids: BTreeSet<&str> = t
                        .tasks
                        .iter()
                        .filter(|t| {
                            t.get("listId").and_then(serde_json::Value::as_str)
                                == Some(list.as_str())
                                && picker.concerns(view, cx, t)
                        })
                        .filter_map(|t| t.get("id").and_then(serde_json::Value::as_str))
                        .collect();
                    // A view's picks of the touched tasks alone, the list's others kept.
                    ids.is_empty()
                        || matches!(picker, Picker::View(kind)
                            if views::patch_picks(view, cx, kind, list, picks, &ids).is_some())
                });
            }
            _ => self
                .view_picks
                .retain(|(_, list), _| !forget.contains(list)),
        }
        if delta.full || delta.list_order || !delta.lists.is_empty() {
            let targets = quick_add::targets(self.builder.view());
            if *self.targets != *targets {
                self.targets = targets.into();
            }
        }
        touched
    }

    /// Takes the records read (`None`: gone), patches the view and works the shown screens out
    /// again: with `touched_only`, only those what the records touched concerns ([`Touched`]).
    pub(super) fn apply(
        &mut self,
        records: Vec<(String, Option<LocalRecord>)>,
        touched_only: bool,
        fx: &mut Effects<'_>,
    ) {
        let mut before = touched_only.then(|| {
            let view = self.builder.view();
            records
                .iter()
                .map(|(id, _)| (id.clone(), view.tasks.get(id).cloned()))
                .collect::<BTreeMap<String, Option<Obj>>>()
        });
        // What the view doesn't show touched nothing: after each sync of a change here, its
        // history's new record is read, and the change's own again with the server's `seq`.
        let mut shows: BTreeSet<String> = BTreeSet::new();
        for (id, r) in records {
            if self.take(&id, r) {
                shows.insert(id);
            }
        }
        if let Some(before) = &mut before {
            before.retain(|id, _| shows.contains(id));
        }
        let touched = self.rebuild(before);
        match &touched {
            Some(t) => self.assigned_now(&t.tasks),
            None => self.find_assigned(),
        }
        // (The calendars changing what shows is more than tasks.)
        let calendars = self.calendars_step(fx);
        self.refresh_telling(fx, BTreeSet::new(), touched.as_ref().filter(|_| !calendars));
    }

    /// Takes a record as read: added or replaced unless what's there is newer; removed when it's
    /// gone or has no payload (one the device can't read yet). Whether what the view can show of
    /// it changed.
    pub(super) fn take(&mut self, id: &str, record: Option<LocalRecord>) -> bool {
        if let Some(r) = &record
            && self
                .revs
                .get(id)
                .is_some_and(|&known| older((r.rev, r.seq), known))
            && self.went_back.get(id) != Some(&(r.rev, r.seq))
        {
            return false;
        }
        // For you's and Activity's history, while one shows: brought up to date with what's read
        // (let go else).
        if self
            .shown
            .keys()
            .any(|k| matches!(k, ScreenKey::Updates { .. } | ScreenKey::Activity { .. }))
        {
            let kept = record
                .as_ref()
                .filter(|r| r.payload.is_some())
                .map(|r| feed::history_record(&r.id, &r.space_id, r.payload.clone(), r.rev, r.seq));
            self.history.note(id, kept);
        } else {
            self.history.drop_it();
        }
        let shows = match record {
            Some(r) if r.payload.is_some() => {
                self.revs.insert(r.id.clone(), (r.rev, r.seq));
                self.builder.add(Record {
                    id: r.id,
                    space_id: r.space_id,
                    payload: r.payload,
                })
            }
            _ => {
                self.revs.remove(id);
                self.builder.remove(id)
            }
        };
        self.note(id);
        shows
    }

    /// Keeps [`Screens::reminder_ids`] and [`Screens::settings_ids`] up to date for `id`, as
    /// `builder` holds it now.
    pub(super) fn note(&mut self, id: &str) {
        let payload = self.builder.get(id).and_then(|r| r.payload.as_ref());
        let concerns = ensydo_kernel::reminders::concerns_reminders(payload);
        let settings = payload
            .and_then(|p| p.get("type"))
            .is_some_and(|t| t == "settings");
        for (set, on) in [
            (&mut self.reminder_ids, concerns),
            (&mut self.settings_ids, settings),
        ] {
            if on {
                set.insert(id.to_owned());
            } else {
                set.remove(id);
            }
        }
    }

    /// Reads again what moved, keeping the models meanwhile: after a sync, which may also have
    /// removed records without telling (a list left, a purge), so reading what it named isn't
    /// enough: every record's version is compared ([`Screens::reread_moved`]). Every record,
    /// when the first read failed.
    pub(super) fn reload(&mut self, fx: &mut Effects<'_>) {
        if self.cx.is_none() || !(self.loaded || self.load_failed) {
            return;
        }
        self.load_failed = false;
        self.reads_open += 1;
        let generation = self.generation;
        let (op, waiting) = if self.loaded {
            (StorageOp::Versions, Waiting::Versions { generation })
        } else {
            (StorageOp::All, Waiting::Load { generation })
        };
        // (The spaces first: whose the lists are says which one is the Inbox.)
        self.ask_spaces(fx);
        fx.ask(Effect::Storage(op), crate::Waiting::Screens(waiting));
        self.read_rescued(fx);
    }

    /// Reads again the records whose stored version isn't the one the screens have, and those
    /// the store no longer has (which then come back as missing).
    pub(super) fn reread_moved(&mut self, versions: Vec<(String, u64, u64)>, fx: &mut Effects<'_>) {
        let mut gone: BTreeSet<&String> = self.revs.keys().collect();
        let mut moved = Vec::new();
        self.went_back.clear();
        for (id, rev, seq) in versions {
            gone.remove(&id);
            // (One never readable here is at 0 and 0, and nothing of it shows: not read each time.)
            let known = self.revs.get(&id);
            if known != Some(&(rev, seq)) && (known.is_some() || (rev, seq) != (0, 0)) {
                if known.is_some_and(|&known| older((rev, seq), known)) {
                    self.went_back.insert(id.clone(), (rev, seq));
                }
                moved.push(id);
            }
        }
        moved.extend(gone.into_iter().cloned());
        self.reread(moved, fx);
    }

    /// Whether reads of the records are on their way: the ones here may be older.
    pub(crate) fn reloading(&self) -> bool {
        self.reads_open > 0
    }

    /// Keeps a reminder upload asked at `now` for once the records are read again.
    pub(crate) fn upload_after_load(&mut self, now: i64) {
        self.upload_at = Some(now);
    }

    /// The reminder upload kept for after the reads, once they're in.
    pub(crate) fn upload_due(&mut self) -> Option<i64> {
        if self.reloading() {
            return None;
        }
        self.upload_at.take()
    }

    /// Reads what the engine kept, while Drafts shows ([`Screens::rescued`]).
    pub(super) fn read_rescued(&self, fx: &mut Effects<'_>) {
        if self.cx.is_none() || !self.shown.contains_key(&ScreenKey::Drafts) {
            return;
        }
        // (First, so that Drafts' first model has it: a store answers in order.)
        fx.ask(
            Effect::Storage(StorageOp::GetMeta {
                key: ensydo_kernel::sync::engine::meta::LOOK_ONLY.to_owned(),
            }),
            crate::Waiting::Screens(Waiting::Looked {
                generation: self.generation,
            }),
        );
        fx.ask(
            Effect::Storage(StorageOp::GetMeta {
                key: ensydo_kernel::sync::engine::meta::RESCUED.to_owned(),
            }),
            crate::Waiting::Screens(Waiting::Rescued {
                generation: self.generation,
            }),
        );
    }

    /// Asks for the spaces stored at the last pull ([`Screens::spaces`]) when a list marked as the
    /// Inbox isn't among them: a pull stores the spaces before the records they came with.
    pub(super) fn know_inboxes(&self, read: &[Option<LocalRecord>], fx: &mut Effects<'_>) {
        let marked = |r: &LocalRecord| {
            r.id == r.space_id
                && (r.payload.as_ref())
                    .and_then(|p| p.get("fields")?.get("inbox"))
                    .is_some_and(|v| ensydo_kernel::js::truthy(Some(v)))
        };
        if read
            .iter()
            .flatten()
            .any(|r| marked(r) && !self.spaces.iter().any(|s| s.id == r.id))
        {
            self.ask_spaces(fx);
        }
    }

    /// Asks for the spaces stored at the last pull ([`Screens::spaces`]), while a screen that
    /// needs them is shown (a routine's Move sheet, Browse's shared areas): when it's shown, and
    /// after a sync.
    pub(super) fn read_spaces(&self, fx: &mut Effects<'_>) {
        if self.shown.keys().any(needs_spaces) {
            self.ask_spaces(fx);
        }
    }

    /// Reads the spaces again while the last read failed, whatever is shown: at a tick, and when
    /// a write was refused for them ([`Self::watch_unknown`]).
    pub(crate) fn retry_spaces(&self, fx: &mut Effects<'_>) {
        if self.spaces_failed {
            self.ask_spaces(fx);
        }
    }

    pub(super) fn ask_spaces(&self, fx: &mut Effects<'_>) {
        fx.ask(
            Effect::Storage(StorageOp::GetMeta {
                key: ensydo_kernel::sync::engine::meta::SPACES.to_owned(),
            }),
            crate::Waiting::Screens(Waiting::Spaces {
                generation: self.generation,
            }),
        );
    }

    pub(super) fn reread(&mut self, ids: Vec<String>, fx: &mut Effects<'_>) {
        if ids.is_empty() || self.cx.is_none() {
            return;
        }
        if !self.loaded {
            self.stale.extend(ids);
            if self.load_failed {
                self.reload(fx);
            }
            return;
        }
        let generation = self.generation;
        self.reads_open += 1;
        fx.ask(
            Effect::Storage(StorageOp::GetMany { ids: ids.clone() }),
            crate::Waiting::Screens(Waiting::Reread { generation, ids }),
        );
    }
}

/// Whether a record at the first `rev` and `seq` was read before what's known at the others. A local write moves `rev`; what
/// comes from the server moves `seq`, which only goes back when the server lost data and every
/// record goes out again, with `rev` moved: so `seq` alone doesn't say it.
const fn older((r_rev, r_seq): (u64, u64), (rev, seq): (u64, u64)) -> bool {
    (r_rev < rev && r_seq <= seq) || (r_rev == rev && r_seq < seq)
}
