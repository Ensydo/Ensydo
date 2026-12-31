//! The screens' events and the answers to what they asked for.

use super::*;

/// Handles an [`Event`].
pub fn update(s: &mut Screens, event: Event, fx: &mut Effects<'_>) {
    match event {
        Event::Start {
            now,
            zone,
            me,
            inbox_name,
            language,
            week_starts_on,
            email,
            server,
        } => {
            let tz = Tz::named(&zone);
            // Another account: none of the last one's invitations (asked again once shown), and
            // none of the answers still on their way for it.
            if s.cx.as_ref().map(|c| (&c.me, &c.email)) != Some((&me, &email)) {
                s.notices.forget();
                s.invites = invitations::InvitesSlot {
                    stale: true,
                    generation: s.invites.generation.wrapping_add(1),
                    ..Default::default()
                };
                s.groups.forget();
                s.links.values_mut().for_each(share_link::LinkSlot::forget);
                // Nor the last one's spaces: the same user's stay, a good copy while a read fails.
                s.spaces.clear();
                s.were_in.clear();
                s.emails.clear();
                s.named.clear();
                s.spaces_good = false;
            }
            s.server = server;
            s.zone = zone;
            s.shell_week_start = i64::from(week_starts_on.unwrap_or(1).min(1));
            s.kept.clear();
            #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
            let now = now as f64;
            s.notices.opened = now;
            if s.cx.as_ref().is_some_and(|cx| cx.me != me) {
                s.assigned_in.clear();
                s.were_in.clear();
            }
            s.cx = Some(Cx {
                now,
                today: tz.local_date(now),
                tz,
                me,
                inbox_name,
                language,
                week_start: s.shell_week_start,
                email,
                people: ListPeople::default(),
                emails: Arc::new(s.emails.clone()),
            });
            s.generation = s.generation.wrapping_add(1);
            s.loaded = false;
            s.spaces_read = false;
            s.rescued_read = false;
            s.spaces_failed = false;
            // A new run: spaces that don't parse ask for a sync again (another user's, or the
            // same user's after a sign-in again).
            s.spaces_sync_asked = false;
            s.load_failed = false;
            s.load_error = None;
            s.behind = false;
            s.reads_open = 0;
            s.stale.clear();
            s.comment_drafts.forget();
            // The kept screens first, then every record.
            fx.ask(
                Effect::Storage(StorageOp::GetMeta {
                    key: kept::KEY.to_owned(),
                }),
                crate::Waiting::Screens(Waiting::Kept {
                    generation: s.generation,
                }),
            );
            s.refresh(fx);
        }
        Event::Tick { now } => {
            if s.load_failed {
                s.reload(fx);
            }
            s.retry_spaces(fx);
            let Some(cx) = s.cx.as_mut() else { return };
            let now_ms = now;
            #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
            let now = now as f64;
            cx.now = now;
            let today = cx.tz.local_date(now);
            let new_day = today != cx.today;
            if new_day {
                cx.today = today;
            }
            // The shell's one timer has fired (perhaps a little early): the next due time is
            // told again even when it's the same.
            s.calendars.wake_at = None;
            let changed = s.calendars_step(fx);
            // Today's and Upcoming's events turn past as the clock moves.
            let event_ended = s.shown.values().any(|v| match v {
                Screen::Today(t) => t.events.next_change_at.is_some_and(|at| at <= now_ms),
                Screen::Upcoming(u) => u.events.next_change_at.is_some_and(|at| at <= now_ms),
                Screen::Tiles(t) => t.next_change_at.is_some_and(|at| at <= now_ms),
                _ => false,
            });
            // A reminder comes due, or a missed one leaves the week.
            let reminder_moved = s.shown.values().any(|v| {
                matches!(v, Screen::Reminders(r) if r.next_change_at.is_some_and(|at| at <= now))
            });
            // The next alarm's time came: the alarms are worked out from then.
            let alarm_came = matches!(
                s.shown.get(&ScreenKey::Alarms),
                Some(Screen::Alarms(a)) if a.next_change_at.is_some_and(|at| at <= now)
            );
            // A note turns a week old.
            let note_aged = s.shown.values().any(|v| {
                matches!(v, Screen::Notes(n) if n.next_change_at.is_some_and(|at| at <= now_ms))
            });
            // Tonight's reminder chips lose an hour.
            let card_moved = s.shown.values().any(
                |v| matches!(v, Screen::Task(t) if t.next_change_at.is_some_and(|at| at <= now_ms)),
            );
            // Plan mode's free stretches today start from the next half hour (only while it's on).
            let plan_moved = s.shown.values().any(|v| {
                matches!(v, Screen::CalendarDays(d) if d.plan_moves_at.is_some_and(|at| at <= now_ms))
            });
            if new_day || changed || reminder_moved || alarm_came || card_moved || note_aged {
                s.refresh(fx);
            } else {
                if event_ended {
                    // Only the events moved: the tasks' parts stay as they are.
                    s.refresh_events(fx);
                }
                if plan_moved {
                    // Only the calendar's runs of days show the stretches.
                    s.refresh_days(fx);
                }
                s.refresh_layers(fx);
            }
        }
        Event::Show { key } => {
            if s.load_failed {
                s.reload(fx);
            }
            // A task's comment not sent is read when its card is first shown (once every record is).
            if let ScreenKey::Task { id } = &key
                && s.loaded
            {
                let ids = s.draft_ids(id);
                s.comment_drafts.read(&ids, fx);
            }
            // A members screen asks for its people each time it's shown (the dialog's `load()`),
            // unless an ask is on its way already, and is told once, after the ask ([`people`]).
            if let ScreenKey::Members { list } = &key {
                let asking = s.asking.contains(list);
                let slot = s.people.entry(list.clone()).or_default();
                slot.stale = !asking;
                slot.failed = false;
                let screen = s.compute(&key);
                s.shown.insert(key.clone(), screen);
                s.unannounced.insert(key);
                return;
            }
            if let ScreenKey::Today { look } = &key {
                s.today_look.clone_from(look);
            }
            // The invitations are asked the first time they're shown (and after each sync while
            // they are, [`invitations`]).
            if key == ScreenKey::Invitations && s.invites.data.is_none() && !s.invites.asking {
                s.invites.stale = true;
            }
            // The groups each time they're shown (the web's page asks as it opens).
            if matches!(key, ScreenKey::Groups | ScreenKey::ShareGroups { .. }) {
                s.groups.shown();
            }
            // So is a list's link.
            if let ScreenKey::ShareLink { list } = &key {
                s.links.entry(list.clone()).or_default().shown();
            }
            // (What it picks from the lists is kept for the changes to come and the next time.)
            if key.keeps_today_picks() {
                s.pick_today();
            }
            if let Some(picker) = Picker::of(&key) {
                s.pick_views(Some(picker));
            }
            let screen = s.compute(&key);
            s.held_in.remove(&key);
            // Search is a new key per letter typed: it reads the spaces once, a sync reads them again.
            let spaces =
                needs_spaces(&key) && !(matches!(key, ScreenKey::Search { .. }) && s.spaces_read);
            let plan = key == ScreenKey::CalendarPlan;
            let drafts = key == ScreenKey::Drafts;
            if s.shown.get(&key) != Some(&screen) {
                s.shown.insert(key.clone(), screen);
                fx.tell(Effect::Screens { changed: vec![key] });
            }
            // Plan mode on: the runs of days shown say when today's free stretches move.
            if plan {
                s.refresh_days(fx);
            }
            if spaces && s.cx.is_some() {
                s.read_spaces(fx);
            }
            if drafts {
                s.read_rescued(fx);
            }
        }
        Event::Window {
            key,
            from,
            to,
            all_tags,
            done,
        } => {
            // Kept for a screen not shown yet too: a shell sends it before `Show`, so the first
            // model it reads is already the window (not a whole long list).
            let at = window::Window {
                from,
                to: to.max(from),
                all_tags,
                done,
            };
            if s.windows.insert(key.clone(), at) != Some(at) && s.shown.contains_key(&key) {
                fx.tell(Effect::Screens { changed: vec![key] });
            }
        }
        Event::Hide { key } => {
            // The people it needed are let go by [`people`], unless Today still needs them.
            s.shown.remove(&key);
            s.held_in.remove(&key);
            s.tallies.remove(&key);
            s.windows.remove(&key);
            // Plan mode off: they stop, so the clock wakes nothing for it.
            if key == ScreenKey::CalendarPlan {
                s.refresh_days(fx);
            }
        }
        Event::Changed { ids } => s.reread(ids, fx),
        Event::Keep => {
            let Some(cx) = s.cx.as_ref().filter(|_| s.loaded) else {
                return;
            };
            // Today too when it isn't shown, as a list or a board (as it was shown last): the
            // screen a start most wants at once.
            let key = ScreenKey::Today {
                look: s.today_look.clone(),
            };
            let today = (!s.shown.keys().any(ScreenKey::shows_today)).then(|| s.compute(&key));
            let shown = s.shown.iter().chain(today.as_ref().map(|t| (&key, t)));
            let spaces = s.spaces_good.then_some(s.spaces.as_slice());
            if let Some(value) = kept::write(cx, &s.zone, shown, spaces, &s.were_in) {
                fx.ask(
                    Effect::Storage(StorageOp::SetMeta {
                        key: kept::KEY.to_owned(),
                        value,
                    }),
                    crate::Waiting::Screens(Waiting::Keep),
                );
            }
        }
        Event::RefreshCalendars { id } => {
            calendars::refresh(&mut s.calendars, id.as_deref(), s.builder.view());
            if s.calendars_step(fx) {
                s.refresh(fx);
            }
        }
        Event::TryCalendar { url, then } => {
            calendars::try_link(&mut s.calendars, &url, then, s.builder.view(), fx);
            s.refresh(fx);
        }
        Event::ForgetCalendarCheck => {
            if calendars::forget_check(&mut s.calendars) {
                s.refresh(fx);
            }
        }
        Event::NoticesTold { keys } => {
            if s.notices.told(&keys) {
                s.refresh_only(fx, BTreeSet::new(), vec![ScreenKey::Notices]);
            }
        }
        Event::OwnGone => {
            if s.notices.own_gone() {
                s.refresh_only(fx, BTreeSet::new(), vec![ScreenKey::Notices]);
            }
        }
        Event::CommentDraft { task, body } => {
            s.keep_draft(task, body, fx);
        }
        Event::CardTask { id } => {
            if s.held != id {
                // Closed (or another task): the one held leaves the views it no longer belongs in.
                s.held = id;
                let held_in: Vec<ScreenKey> = std::mem::take(&mut s.held_in).into_iter().collect();
                s.refresh_only(fx, BTreeSet::new(), held_in);
            }
        }
    }
}

/// Takes what syncs brought in (`arrived`, this device `here`, at `now`): what the view has of
/// it now is told on [`ScreenKey::Notices`] ([`notices`]).
pub fn notices(
    s: &mut Screens,
    arrived: Vec<ensydo_kernel::sync::shell::Received>,
    here: Option<String>,
    now: f64,
    fx: &mut Effects<'_>,
) {
    if arrived.is_empty() && !s.notices.waiting() {
        return;
    }
    // (Before every record is read, what came waits: the view has none of it yet.)
    let Some(cx) = s.cx.clone() else {
        return;
    };
    let settings = s.settings_fields().cloned();
    let loaded = s.loaded;
    let v = s.builder.view();
    let followed = s
        .notices
        .follow(arrived, here, now, v, &cx, settings.as_ref());
    if (s.notices.retract_seen(v) | followed) && loaded {
        s.refresh_only(fx, BTreeSet::new(), vec![ScreenKey::Notices]);
    }
}

/// The write a tried calendar link left ([`Event::TryCalendar`]), for the calendar feature to
/// carry out (the core's `follow`).
pub fn calendar_write(s: &mut Screens) -> Option<calendars::CalendarWrite> {
    calendars::take_write(&mut s.calendars)
}

/// Continues after storage answered a [`Waiting`]. Answers for an earlier start are dropped.
///
/// # Errors
/// [`WrongAnswer`] when storage answered with the wrong kind of answer.
pub fn resolve(
    s: &mut Screens,
    model: &mut Model,
    waiting: Waiting,
    answer: Answer,
    fx: &mut Effects<'_>,
) -> Result<(), WrongAnswer> {
    if let Waiting::Load { generation }
    | Waiting::Versions { generation }
    | Waiting::Reread { generation, .. } = &waiting
        && *generation == s.generation
    {
        s.reads_open = s.reads_open.saturating_sub(1);
    }
    match (waiting, answer) {
        (Waiting::Load { generation }, Answer::Records { records }) => {
            if generation != s.generation {
                return Ok(());
            }
            // Only what moved goes to the builder: a record at the `rev` and `seq` it has is as it
            // was, one it knows newer is kept (a write read again meanwhile: `take`), one the
            // read doesn't have went (a list left, a purge).
            let mut read: BTreeSet<String> = BTreeSet::new();
            let mut moved: Vec<(String, Option<LocalRecord>)> = Vec::new();
            for r in records {
                read.insert(r.id.clone());
                if s.revs.get(&r.id) != Some(&(r.rev, r.seq)) {
                    moved.push((r.id.clone(), Some(r)));
                }
            }
            moved.extend(
                s.revs
                    .keys()
                    .filter(|id| !read.contains(*id))
                    .map(|id| (id.clone(), None)),
            );
            // (Read again after a sync, the screens shown keep their models unless what moved
            // concerns them; the first read after a start works every screen out.)
            let again = s.loaded;
            s.loaded = true;
            if let Some(error) = s.load_error.take()
                && model.error.as_ref() == Some(&error)
            {
                model.error = None;
                fx.render();
            }
            // Every shown screen is worked out now; one whose model is the kept one isn't told.
            s.kept.clear();
            s.apply(moved, again, fx);
            let stale = std::mem::take(&mut s.stale);
            s.reread(stale.into_iter().collect(), fx);
            if std::mem::take(&mut s.behind) {
                s.reload(fx);
            }
            // A card shown before every record was read: its draft now.
            s.read_card_drafts(fx);
        }
        (Waiting::Versions { generation }, Answer::Versions { versions }) => {
            if generation == s.generation {
                s.reread_moved(versions, fx);
            }
        }
        (Waiting::Reread { generation, ids }, Answer::Many { records }) => {
            if generation != s.generation {
                return Ok(());
            }
            if records.len() != ids.len() {
                model.error = Some(crate::features::list::wrong_answer());
                return Err(WrongAnswer);
            }
            s.know_inboxes(&records, fx);
            s.apply(ids.into_iter().zip(records).collect(), true, fx);
            // A shown card's task may have come from another list just now, with its draft.
            s.read_card_drafts(fx);
        }
        (Waiting::CalendarCache, answer) => {
            let cx = s.cx.as_ref().filter(|_| s.loaded);
            match calendars::cache_read(&mut s.calendars, answer, s.builder.view(), cx, fx) {
                Ok(true) => s.refresh(fx),
                // The alarms waited for the files, whatever they hold.
                Ok(false) if s.shown.contains_key(&ScreenKey::Alarms) => s.refresh(fx),
                Ok(false) => {}
                Err(e) => {
                    model.error = Some(crate::features::list::wrong_answer());
                    return Err(e);
                }
            }
        }
        (Waiting::CalendarFetch(w), answer) => {
            let cx = s.cx.as_ref().filter(|_| s.loaded);
            match calendars::fetched(&mut s.calendars, &w, answer, s.builder.view(), cx, fx) {
                Ok(true) => s.refresh(fx),
                Ok(false) => {}
                Err(e) => {
                    model.error = Some(crate::features::list::wrong_answer());
                    return Err(e);
                }
            }
        }
        (Waiting::CalendarTry(w), answer) => {
            let cx = s.cx.as_ref();
            match calendars::tried(&mut s.calendars, &w, answer, s.builder.view(), cx) {
                Ok(true) => s.refresh(fx),
                Ok(false) => {}
                Err(e) => {
                    model.error = Some(crate::features::list::wrong_answer());
                    return Err(e);
                }
            }
        }
        // A file that couldn't be kept is fetched again on the next start.
        (Waiting::CalendarWrite, Answer::Done | Answer::Failed { .. }) => {}
        // Screens that couldn't be kept are worked out at the next start, as before.
        (Waiting::Keep, Answer::Done | Answer::Failed { .. }) => {}
        // A draft that couldn't be written is kept while the app runs, and written again at its
        // next keep.
        (
            Waiting::CommentDraftKept { epoch, task, write },
            answer @ (Answer::Done | Answer::Failed { .. }),
        ) => {
            let stored = matches!(answer, Answer::Done);
            if s.comment_drafts.written(epoch, task.clone(), write, stored) {
                let former = s.draft_ids(&task).split_off(1);
                s.comment_drafts.clear(&former, fx);
            }
        }
        (
            Waiting::CommentDraft { epoch, task },
            answer @ (Answer::Meta { .. } | Answer::Failed { .. }),
        ) => {
            let value = match answer {
                Answer::Meta { value } => value,
                _ => None,
            };
            let card = ScreenKey::Task { id: task.clone() };
            let shows = value.as_ref().is_some_and(|v| !v.trim().is_empty());
            // (Not if one was typed since: it's newer.) A card shown already gets its draft.
            if s.comment_drafts.read_back(epoch, task, value) && s.loaded {
                if shows {
                    s.refresh_only(fx, BTreeSet::new(), vec![card]);
                }
                // Nothing under the ID a moved task has now: under the ones it had before.
                s.read_card_drafts(fx);
            }
        }
        (Waiting::Kept { generation }, answer @ (Answer::Meta { .. } | Answer::Failed { .. })) => {
            if generation != s.generation {
                return Ok(());
            }
            if let (Answer::Meta { value: Some(value) }, Some(cx)) = (answer, s.cx.as_ref()) {
                let taken = kept::read(&value, cx, &s.zone);
                s.kept = taken.screens.into_iter().collect();
                for (list, people) in taken.people {
                    s.were_in.entry(list).or_insert(people);
                }
                // The last run's spaces, unless this run read them already: a good copy while
                // their read fails (a cold start).
                if !s.spaces_good
                    && let Some(spaces) = taken.spaces
                {
                    s.spaces = spaces;
                    s.spaces_good = true;
                }
                s.know_people();
            }
            // The shown screens still loading show what was kept.
            let mut changed = Vec::new();
            for (key, model) in &mut s.shown {
                if let (Screen::Loading, Some(kept)) = (&*model, s.kept.get(key)) {
                    *model = kept.clone();
                    changed.push(key.clone());
                }
            }
            if !changed.is_empty() {
                fx.tell(Effect::Screens { changed });
            }
            // Asked before every record, so they're read first (a store answers in order).
            if !s.kept.is_empty() {
                calendars::read_ahead(&mut s.calendars, fx);
            }
            // So are the spaces: whose the lists are says which one is the Inbox.
            s.ask_spaces(fx);
            s.reads_open += 1;
            fx.ask(
                Effect::Storage(StorageOp::All),
                crate::Waiting::Screens(Waiting::Load { generation }),
            );
        }
        (Waiting::Looked { generation }, answer) => {
            // (A read that failed keeps what was read before.)
            let (true, Answer::Meta { value }) = (generation == s.generation, answer) else {
                return Ok(());
            };
            let looked: Vec<ensydo_kernel::sync::engine::LookOnly> = value
                .filter(|v| !v.is_empty())
                .and_then(|v| serde_json::from_str(&v).ok())
                .unwrap_or_default();
            if looked != s.looked {
                s.looked = looked;
                if s.rescued_read {
                    s.refresh(fx);
                }
            }
        }
        (Waiting::Rescued { generation }, answer) => {
            // (A read that failed keeps what was read before.)
            if generation != s.generation {
                return Ok(());
            }
            let first = !std::mem::replace(&mut s.rescued_read, true);
            if let Answer::Meta { value } = answer {
                let rescued: Vec<ensydo_kernel::sync::engine::Rescued> = value
                    .filter(|v| !v.is_empty())
                    .and_then(|v| serde_json::from_str(&v).ok())
                    .unwrap_or_default();
                // Their lists' history, read each time (it says what happened to them).
                let spaces: BTreeSet<String> = rescued
                    .iter()
                    .filter(|k| !k.partial.unwrap_or(false))
                    .map(|k| k.space_id.clone())
                    .collect();
                s.draft_logs.retain(|space, _| spaces.contains(space));
                for space in spaces {
                    fx.ask(
                        Effect::Storage(StorageOp::BySpace {
                            space_id: space.clone(),
                        }),
                        crate::Waiting::Screens(Waiting::DraftLogs { generation, space }),
                    );
                }
                if rescued != s.rescued {
                    s.rescued = rescued;
                    s.refresh(fx);
                    return Ok(());
                }
            }
            if first {
                s.refresh(fx);
            }
        }
        (Waiting::DraftLogs { generation, space }, Answer::Records { records }) => {
            if generation != s.generation {
                return Ok(());
            }
            let logs: Vec<_> = records
                .into_iter()
                .filter(|r| {
                    r.payload.as_ref().is_some_and(|p| {
                        p.get("type").and_then(serde_json::Value::as_str) == Some("log")
                    })
                })
                .collect();
            if s.draft_logs.get(&space) != Some(&logs) {
                s.draft_logs.insert(space, logs);
                s.refresh(fx);
            }
        }
        // (A read that failed keeps what was read before.)
        (Waiting::DraftLogs { .. }, _) => {}
        (Waiting::Spaces { generation }, answer) => {
            if generation != s.generation {
                return Ok(());
            }
            // A read that failed is read too, with the spaces known so far (a good copy, this
            // run's or the last's, or none): what waits for them (the Routines page) doesn't
            // wait for good. Without a good copy, or for a list missing from it that came from
            // the server, whose lists the routines are in isn't known: writes on them are
            // refused ([`Screens::watch_unknown`]) until a later read (after the next sync, a
            // screen shown again, a tick or a refused write) works. None stored, or "", is none
            // (the engine's `meta_list`). Spaces that don't parse count as a failed read, and a
            // sync is asked for, once a run (they're read again at every tick: a sync each time
            // would fail each time while they stay as they are).
            let read = match answer {
                Answer::Meta { value: None } => Some(Vec::new()),
                Answer::Meta { value: Some(v) } if v.is_empty() => Some(Vec::new()),
                Answer::Meta { value: Some(v) } => {
                    let read = serde_json::from_str(&v).ok();
                    if read.is_none() && !s.spaces_sync_asked {
                        s.spaces_sync_asked = true;
                        fx.tell(Effect::Sync(SyncOp::PushSoon));
                    }
                    read
                }
                _ => None,
            };
            let failed = read.is_none();
            let spaces = read.unwrap_or_else(|| s.spaces.clone());
            s.spaces_failed = failed;
            if !failed {
                s.spaces_good = true;
                // Should they stop parsing later in this run, a sync is asked for again.
                s.spaces_sync_asked = false;
            }
            if spaces != s.spaces || !s.spaces_read {
                // @feature:share.live
                // Someone joined, left or got another role in a list whose people are shown (a
                // pull the server's "sync" brought says so by its `membersTag`): asked again, as
                // the web's `refreshMembers` after every sync. Not on the first read: a slot is
                // asked when it's made.
                if s.spaces_read {
                    people_moved(s, &spaces);
                }
                s.spaces = spaces;
                s.browse.get_mut().take();
                s.spaces_read = true;
                s.know_people();
                s.find_assigned();
                // Rows say their lists' areas, which follow who owns and shares them.
                s.rows.get_mut().clear();
                // The lists the user only watches are the view's: their routines change.
                if s.loaded {
                    s.rebuild(None);
                }
                s.refresh(fx);
            }
        }
        (
            waiting @ (Waiting::Load { generation }
            | Waiting::Versions { generation }
            | Waiting::Reread { generation, .. }),
            Answer::Failed { message },
        ) => {
            if generation == s.generation {
                s.load_failed = !s.loaded && matches!(waiting, Waiting::Load { .. });
                let error = ViewError::Shell { message };
                if s.load_failed {
                    s.load_error = Some(error.clone());
                }
                model.error = Some(error);
                fx.render();
                // The records couldn't be read: the kept models aren't shown as if they were.
                if !s.loaded && !s.kept.is_empty() {
                    s.kept.clear();
                    s.refresh(fx);
                }
            }
        }
        _ => {
            model.error = Some(crate::features::list::wrong_answer());
            return Err(WrongAnswer);
        }
    }
    Ok(())
}

/// What a call's requests say changed in storage: records a sync brought in, and records a
/// write finished with (the screens read those again); and whether a sync or an open finished
/// (the screens compare every record's version: [`Screens::reload`]).
pub(crate) fn changed_ids(requests: &[Request]) -> (Vec<String>, bool) {
    let mut ids = BTreeSet::new();
    let mut synced = false;
    for r in requests {
        match &r.effect {
            Effect::Sync(SyncOp::Done {
                call: Call::Sync | Call::Open,
                ..
            }) => synced = true,
            // Many records, lists among them: every record's version is compared.
            Effect::Sync(SyncOp::Done {
                call: Call::Import { .. },
                ..
            }) => synced = true,
            Effect::Sync(SyncOp::Received { ids: got }) => ids.extend(got.iter().cloned()),
            Effect::Sync(SyncOp::Done {
                call: Call::Write { id } | Call::Add { id: Some(id) },
                error: None,
            }) => {
                ids.insert(id.clone());
            }
            Effect::Sync(SyncOp::Done {
                call:
                    Call::Batch { ids: wrote, .. }
                    | Call::Reminder { ids: wrote }
                    | Call::Lists { ids: wrote, .. },
                ..
            }) => ids.extend(wrote.iter().cloned()),
            #[cfg(feature = "screens")]
            Effect::Sync(SyncOp::Done {
                call:
                    Call::Checkin { written, .. }
                    | Call::RoutineSet { written, .. }
                    | Call::RoutineCategory { written, .. }
                    | Call::RoutineJoined { written, .. }
                    | Call::RoutineMoved { written, .. }
                    | Call::RoutineShared { written, .. }
                    | Call::RoutineSaved { written, .. },
                error: None,
            }) => ids.extend(written.iter().cloned()),
            // The tasks Ask made or changed.
            #[cfg(feature = "screens")]
            Effect::Sync(SyncOp::Done {
                call:
                    Call::Ask {
                        outcome:
                            Some(
                                crate::features::ask::Outcome::Made { ids: written }
                                | crate::features::ask::Outcome::Changed { ids: written, .. }
                                | crate::features::ask::Outcome::Undone { ids: written, .. },
                            ),
                        ..
                    },
                ..
            }) => ids.extend(written.iter().cloned()),
            Effect::Files(op) => ids.extend(op.wrote()),
            // A backup restored: many records, lists among them, written by the engine itself
            // (a first restore's go in behind screens that are open already): every record's
            // version is compared, as after an import. Also after a restore that failed, which
            // may have written some before it stopped. A profile's tasks added (Start syncing's
            // move, or going back) are written the same way.
            Effect::Account(account::AccountOp::Done {
                call: account::Call::RestoreBackup | account::Call::AddLocal,
                ..
            }) => synced = true,
            // The user's profile: its record is its space's id (a sync that only shared it, or
            // found nothing to do, changed nothing shown).
            Effect::Sharing(sharing::SharingOp::Done {
                result:
                    sharing::Outcome::ProfileUpdated { space_id }
                    | sharing::Outcome::ProfileSynced {
                        space_id,
                        made: true,
                        ..
                    },
                ..
            }) => {
                ids.insert(space_id.clone());
            }
            _ => {}
        }
    }
    (ids.into_iter().collect(), synced)
}

/// Whether a request says a sync ended.
fn ends_sync(r: &Request) -> bool {
    matches!(
        &r.effect,
        Effect::Sync(SyncOp::Done {
            call: Call::Sync,
            ..
        })
    )
}

/// After any call: reads again what the call's requests say changed, and `wrote` (records the
/// core's own features wrote).
pub(crate) fn follow(s: &mut Screens, fx: &mut Effects<'_>, wrote: Vec<String>) {
    let (mut ids, synced) = changed_ids(fx.requests());
    // Drafts: what the engine kept changed (restored, let go, kept anew).
    let wrote_meta = |name: &str, fx: &Effects<'_>| {
        fx.requests().iter().any(|r| {
            matches!(&r.effect, Effect::Storage(StorageOp::SetMeta { key, .. } | StorageOp::SetMetaIf { key, .. })
                if key == name)
        })
    };
    if wrote_meta(ensydo_kernel::sync::engine::meta::RESCUED, fx)
        || wrote_meta(ensydo_kernel::sync::engine::meta::LOOK_ONLY, fx)
    {
        s.read_rescued(fx);
    }
    // Whose the lists are, as soon as a pull stored it: a call that syncs within itself (handing
    // a list over) doesn't end as a sync, and which list is the Inbox goes by it.
    if s.spaces_read && wrote_meta(ensydo_kernel::sync::engine::meta::SPACES, fx) {
        s.ask_spaces(fx);
    }
    if synced {
        if !s.loaded {
            // The first read is on its way (or failed): what's named is read again after it, and
            // after a sync everything, for what it removed. (Not after the engine's open: every
            // start has one, and would read everything twice.)
            s.stale.extend(ids);
            s.behind |= !s.load_failed && fx.requests().iter().any(ends_sync);
        }
        s.reload(fx);
        return;
    }
    ids.extend(wrote);
    // A picture put on the profile or taken off it is kept in the settings too.
    let profiled = fx.requests().iter().any(|r| {
        matches!(
            &r.effect,
            Effect::Sharing(sharing::SharingOp::Done {
                result: sharing::Outcome::ProfileUpdated { .. },
                ..
            })
        )
    });
    if profiled {
        ids.extend(s.settings_ids.iter().cloned());
    }
    s.reread(ids, fx);
}
