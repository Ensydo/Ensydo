//! Updates › For you (the web's `ForYouView.svelte`, `updates-seen.ts`): what others did in the
//! shared lists over the last week as feed cards ([`feed`]), newest first, and the missed
//! reminders that still wait above them. The order never changes with what's been seen: new
//! lines carry a dot and "Seen up to here" marks where the seen cards start.
//!
//! What's seen is taken when For you opens (the key's `opened`: the shell sends a new one when
//! it opens and when the app comes back to it), so the dots don't go while it's read. A look
//! (the shell's, a few seconds in view or on leaving) sends the updates feature's `look` with
//! [`UpdatesScreen::look`]: the looked and seen marks move to where this device has synced
//! those spaces, on every device.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::history::HistoryEvent;
use ensydo_kernel::hlc::parse_hlc;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::feed::{self, FeedCard, Say};
use super::reminders::Missed;
use super::row::Rows;

/// How old news For you lists (`BACKGROUND_NEWS_DAYS`).
pub const NEWS_DAYS: f64 = 7.0;
const DAY_MS: f64 = 86_400_000.0;
/// How many events show at first, and how many more each "Show more" adds (For you's `step`).
pub const STEP: u32 = 40;

/// The looked marks as For you opened (`SeenSnapshot`, without the records: their seqs are
/// read as they are).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Seen {
    /// Up to which seq each space was looked at.
    pub marks: BTreeMap<String, f64>,
    /// When each space's mark was last moved (ms).
    pub times: BTreeMap<String, f64>,
}

impl Seen {
    /// `seenSnapshot`: the view's looked marks, and when each moved from the `looked` records.
    pub fn take<'r>(
        view: &ViewData,
        looked: impl IntoIterator<Item = &'r serde_json::Map<String, Value>>,
    ) -> Self {
        let marks = view
            .looked
            .iter()
            .filter_map(|(space, v)| Some((space.clone(), v.as_f64()?)))
            .collect();
        let mut times: BTreeMap<String, f64> = BTreeMap::new();
        for p in looked {
            let Some(space) = p
                .get("fields")
                .and_then(|f| f.get("space"))
                .and_then(Value::as_str)
            else {
                continue;
            };
            let stamp = p
                .get("ts")
                .and_then(|t| t.get("seq"))
                .and_then(Value::as_str)
                .or_else(|| p.get("t").and_then(Value::as_str));
            #[expect(
                clippy::cast_precision_loss,
                reason = "an HLC's wall time: under 2^47 ms"
            )]
            let wall = stamp
                .and_then(|s| parse_hlc(s).ok())
                .map_or(0.0, |h| h.wall as f64);
            let t = times.entry(space.to_owned()).or_insert(0.0);
            if wall > *t {
                *t = wall;
            }
        }
        Self { marks, times }
    }

    /// `eventSeen`: its record is at or before its space's mark, or it happened before the mark
    /// was set. `record`: the record's space and seq, when the device has it.
    pub fn seen(&self, e: &HistoryEvent, record: Option<(&str, u64)>) -> bool {
        let list = e.get("list").and_then(Value::as_str).unwrap_or("");
        let space = record.map_or(list, |(s, _)| s);
        #[expect(clippy::cast_precision_loss, reason = "a server seq: far under 2^53")]
        if let Some((_, seq)) = record
            && seq > 0
            && seq as f64 <= self.marks.get(space).copied().unwrap_or(0.0)
        {
            return true;
        }
        let at = e.get("at").and_then(Value::as_f64).unwrap_or(f64::NAN);
        at <= self.times.get(space).copied().unwrap_or(0.0)
    }
}

/// For you's model.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdatesScreen {
    /// How many of others' changes are new (`updates_summary`); 0: none.
    pub fresh: u32,
    /// Others did something this week and all of it was seen (`updates_nothing_new`).
    pub nothing_new: bool,
    /// The missed reminders that still wait, newest first (the Reminders tool's).
    pub missed: Vec<Missed>,
    /// Others' changes of the last week as cards, newest first, up to the key's `limit`.
    pub cards: Vec<FeedCard>,
    /// The card "Seen up to here" goes above.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seen_at: Option<usize>,
    /// There are more events than shown: "Show more" (a key with a larger `limit`).
    pub more: bool,
    /// The spaces of what shows as new: the updates feature's `look` takes them.
    pub look: Vec<String>,
    /// Nothing to show: "All caught up".
    pub empty: bool,
}

/// What For you is worked out from besides the view.
pub struct Inputs<'a> {
    /// Every event, newest first.
    pub events: &'a [HistoryEvent],
    /// The looked marks as it opened.
    pub seen: &'a Seen,
    /// A record's space and seq.
    pub record: &'a dyn Fn(&str) -> Option<(String, u64)>,
    /// The lists others are in.
    pub shared: &'a BTreeSet<String>,
    /// The missed reminders.
    pub missed: Vec<Missed>,
    /// How many events to show.
    pub limit: u32,
    /// The addresses known of people ([`Say::emails`]).
    pub emails: &'a super::members::Emails,
}

/// For you's model.
pub(super) fn build(view: &ViewData, cx: &Cx, rows: &Rows<'_>, i: Inputs<'_>) -> UpdatesScreen {
    let me = cx.me.as_deref().unwrap_or("");
    let since = cx.now - NEWS_DAYS * DAY_MS;
    let mut others: Vec<&HistoryEvent> = Vec::new();
    if !me.is_empty() && !i.shared.is_empty() {
        for e in i.events {
            // (Newest first: only up to the first one older than that.)
            if e.get("at")
                .and_then(Value::as_f64)
                .is_none_or(|at| at < since)
            {
                break;
            }
            if feed::area_made(view, e) {
                continue;
            }
            let by = e.get("by").and_then(Value::as_str).unwrap_or("");
            if !by.is_empty() && by != me {
                others.push(e);
            }
        }
    }
    let record_of = |e: &HistoryEvent| {
        let id = e
            .get("comment")
            .and_then(Value::as_str)
            .or_else(|| e.get("item").and_then(Value::as_str))
            .unwrap_or("");
        (i.record)(id)
    };
    let fresh = |e: &HistoryEvent| {
        let r = record_of(e);
        !i.seen.seen(e, r.as_ref().map(|(s, q)| (s.as_str(), *q)))
    };
    let mut look: Vec<String> = Vec::new();
    let mut fresh_count = 0_u32;
    for e in &others {
        if fresh(e) {
            fresh_count += 1;
            let space = record_of(e).map_or_else(
                || {
                    e.get("list")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_owned()
                },
                |(s, _)| s,
            );
            if !space.is_empty() && !look.contains(&space) {
                look.push(space);
            }
        }
    }
    let limit = usize::try_from(i.limit.max(STEP)).unwrap_or(usize::MAX);
    let shown = others.get(..others.len().min(limit)).unwrap_or_default();
    let say = Say::new(view, cx, i.emails);
    let cards = feed::cards(&say, rows, shown, &fresh);
    let seen_at = feed::seen_line_at(&cards);
    let empty = others.is_empty() && i.missed.is_empty();
    UpdatesScreen {
        fresh: fresh_count,
        nothing_new: fresh_count == 0 && !others.is_empty(),
        missed: i.missed,
        cards,
        seen_at,
        more: others.len() > limit,
        look,
        empty,
    }
}

#[cfg(test)]
mod tests {
    use std::collections::{BTreeMap, BTreeSet};

    use ensydo_kernel::history::HistoryEvent;
    use ensydo_kernel::view::{ListOwners, Record, ViewData, ViewOptions, project};
    use indexmap::IndexMap;
    use serde_json::{Value, json};

    use super::{Inputs, Seen, UpdatesScreen, build};
    use crate::screens::feed::{Detail, Said, SaidCount};
    use crate::screens::row::Rows;
    use crate::screens::zone::Tz;
    use crate::screens::{Cx, Language};

    /// 2026-12-15 12:00 in Berlin.
    const NOW: f64 = 1_765_796_400_000.0;
    const MIN: f64 = 60_000.0;
    const HOUR: f64 = 60.0 * MIN;
    const DAY: f64 = 24.0 * HOUR;

    fn rec(id: &str, space: &str, kind: &str, fields: &Value) -> Record {
        let payload = json!({ "type": kind, "schema": 4, "t": "00000000100aa", "fields": fields });
        Record {
            id: id.into(),
            space_id: space.into(),
            payload: payload.as_object().cloned(),
        }
    }

    fn view() -> ViewData {
        let watched = IndexMap::new();
        project(
            vec![
                rec(
                    "inbox",
                    "inbox",
                    "list",
                    &json!({ "name": "", "order": "a0", "inbox": true }),
                ),
                rec(
                    "L1",
                    "L1",
                    "list",
                    &json!({ "name": "Home", "order": "a1" }),
                ),
                rec(
                    "L2",
                    "L2",
                    "list",
                    &json!({ "name": "Trip", "order": "a2" }),
                ),
                rec(
                    "A1",
                    "A1",
                    "list",
                    &json!({ "name": "Family", "order": "a3", "kind": "area" }),
                ),
                rec(
                    "t1",
                    "L1",
                    "item",
                    &json!({ "kind": "task", "title": "Buy milk", "order": "a" }),
                ),
                rec(
                    "t2",
                    "L1",
                    "item",
                    &json!({ "kind": "task", "title": "Fix the tap", "order": "b" }),
                ),
                rec(
                    "c1",
                    "L1",
                    "comment",
                    &json!({
                        "item": "t2", "body": "On it\n\nTomorrow", "author": "bob",
                        "createdAt": "2026-12-15T08:00:00.000Z", "deletedAt": null,
                    }),
                ),
            ],
            &ViewOptions {
                inbox_name: "Inbox",
                me: Some("me"),
                watched: &watched,
                owners: &ListOwners::default(),
                german: false,
            },
        )
    }

    fn cx() -> Cx {
        Cx {
            now: NOW,
            today: "2026-12-15".into(),
            tz: Tz::named("Europe/Berlin"),
            me: Some("me".into()),
            inbox_name: "Inbox".into(),
            language: Language::default(),
            week_start: 1,
            email: None,
            people: std::sync::Arc::default(),
            emails: std::sync::Arc::default(),
        }
    }

    fn ev(key: &str, at: f64, by: &str, item: &str, kind: &str, extra: &Value) -> HistoryEvent {
        let mut e =
            json!({ "key": key, "at": at, "by": by, "list": "L1", "item": item, "kind": kind });
        for (k, v) in extra.as_object().unwrap() {
            e[k] = v.clone();
        }
        e.as_object().cloned().unwrap()
    }

    fn shared() -> BTreeSet<String> {
        BTreeSet::from(["L1".to_owned()])
    }

    fn run(
        events: &[HistoryEvent],
        seen: &Seen,
        seqs: &BTreeMap<&str, u64>,
        shared: &BTreeSet<String>,
    ) -> UpdatesScreen {
        let v = view();
        let cx = cx();
        let rows = Rows::fresh(&v, &cx.today, cx.me.as_deref());
        let record = |id: &str| seqs.get(id).map(|s| ("L1".to_owned(), *s));
        build(
            &v,
            &cx,
            &rows,
            Inputs {
                events,
                seen,
                record: &record,
                shared,
                missed: Vec::new(),
                limit: 0,
                emails: &super::super::members::Emails::new(),
            },
        )
    }

    fn says(s: &UpdatesScreen) -> Vec<Vec<Vec<SaidCount>>> {
        s.cards
            .iter()
            .map(|c| c.lines.iter().map(|l| l.says.clone()).collect())
            .collect()
    }

    fn once(said: Said) -> SaidCount {
        SaidCount { said, count: 1 }
    }

    #[test]
    fn others_news_of_the_week_shows_as_cards_newest_first_all_new() {
        let events = [
            ev("k1", NOW - HOUR, "bob", "t1", "completed", &json!({})),
            ev(
                "k2",
                NOW - 2.0 * HOUR,
                "me",
                "t1",
                "edited",
                &json!({ "field": "title", "old": "a", "new": "b" }),
            ),
            ev(
                "k3",
                NOW - 3.0 * HOUR,
                "bob",
                "t2",
                "comment",
                &json!({ "comment": "c1" }),
            ),
            ev(
                "k4",
                NOW - 2.0 * DAY,
                "bob",
                "L1",
                "created",
                &json!({ "on": "list" }),
            ),
            // An area made, and news older than a week: left out.
            ev(
                "k5",
                NOW - 3.0 * DAY,
                "bob",
                "A1",
                "created",
                &json!({ "on": "list" }),
            ),
            ev("k6", NOW - 8.0 * DAY, "bob", "t1", "created", &json!({})),
        ];
        let s = run(&events, &Seen::default(), &BTreeMap::new(), &shared());
        assert_eq!(
            says(&s),
            [
                vec![vec![once(Said::Completed)]],
                vec![vec![once(Said::Commented)]],
                vec![vec![once(Said::ListCreated { area: false })]],
            ]
        );
        assert_eq!(s.fresh, 3);
        assert!(!s.nothing_new && !s.empty && !s.more);
        // All new: no line.
        assert_eq!(s.seen_at, None);
        assert_eq!(s.look, ["L1"]);
        let t1 = &s.cards[0];
        assert_eq!(t1.task.as_ref().unwrap().title, "Buy milk");
        assert!(t1.first_of_day && !s.cards[1].first_of_day && s.cards[2].first_of_day);
        assert_eq!(t1.lines[0].by.as_ref().unwrap().id, "bob");
        assert!(t1.lines[0].fresh);
        // A comment's first lines, quoted.
        assert_eq!(s.cards[1].lines[0].quote.as_deref(), Some("On it Tomorrow"));
        assert_eq!(s.cards[2].list.as_ref().unwrap().name, "Home");
    }

    #[test]
    fn seen_up_to_here_goes_after_the_last_card_with_something_new() {
        let events = [
            ev("k1", NOW - HOUR, "bob", "t1", "completed", &json!({})),
            ev(
                "k2",
                NOW - 3.0 * HOUR,
                "bob",
                "t2",
                "comment",
                &json!({ "comment": "c1" }),
            ),
        ];
        // L1 looked at up to seq 5: the comment (seq 3) is seen, the task (seq 9) isn't.
        let seen = Seen {
            marks: BTreeMap::from([("L1".to_owned(), 5.0)]),
            times: BTreeMap::new(),
        };
        let seqs = BTreeMap::from([("t1", 9), ("c1", 3)]);
        let s = run(&events, &seen, &seqs, &shared());
        assert_eq!(s.fresh, 1);
        assert_eq!(s.seen_at, Some(1));
        assert_eq!(s.cards[1].fresh, 0);
        // Everything seen: nothing new, no line.
        let seqs = BTreeMap::from([("t1", 4), ("c1", 3)]);
        let s = run(&events, &seen, &seqs, &shared());
        assert!(s.nothing_new);
        assert_eq!((s.fresh, s.seen_at, s.look.len()), (0, None, 0));
        // Happened before the mark was set: seen, whatever its record's seq.
        let seen = Seen {
            marks: BTreeMap::new(),
            times: BTreeMap::from([("L1".to_owned(), NOW - 2.0 * HOUR)]),
        };
        let s = run(&events, &seen, &BTreeMap::new(), &shared());
        assert_eq!((s.fresh, s.seen_at), (1, Some(1)));
    }

    #[test]
    fn nothing_shared_is_all_caught_up() {
        let events = [ev("k1", NOW - HOUR, "bob", "t1", "completed", &json!({}))];
        let s = run(
            &events,
            &Seen::default(),
            &BTreeMap::new(),
            &BTreeSet::new(),
        );
        assert!(s.empty && s.cards.is_empty() && !s.nothing_new);
    }

    #[test]
    fn one_persons_changes_within_an_hour_share_a_line_and_a_comment_ends_it() {
        let events = [
            ev("k1", NOW - 10.0 * MIN, "bob", "t1", "completed", &json!({})),
            ev(
                "k2",
                NOW - 20.0 * MIN,
                "bob",
                "t1",
                "edited",
                &json!({ "field": "title", "old": "a", "new": "b" }),
            ),
            ev(
                "k3",
                NOW - 30.0 * MIN,
                "bob",
                "t1",
                "edited",
                &json!({ "field": "title", "old": "x", "new": "a" }),
            ),
            ev(
                "k4",
                NOW - 40.0 * MIN,
                "bob",
                "t1",
                "comment",
                &json!({ "comment": "c9" }),
            ),
            ev(
                "k5",
                NOW - 45.0 * MIN,
                "bob",
                "t1",
                "edited",
                &json!({ "field": "tags", "old": ["a"], "new": ["b"] }),
            ),
            // Someone else's: a line of its own, with what changed.
            ev(
                "k6",
                NOW - 50.0 * MIN,
                "sam",
                "t1",
                "edited",
                &json!({ "field": "tags", "old": ["a"], "new": ["b"] }),
            ),
        ];
        let s = run(&events, &Seen::default(), &BTreeMap::new(), &shared());
        let lines = &s.cards[0].lines;
        assert_eq!(
            lines.iter().map(|l| l.says.clone()).collect::<Vec<_>>(),
            [
                // Oldest first, the same change counted.
                vec![
                    SaidCount {
                        said: Said::Renamed,
                        count: 2
                    },
                    once(Said::Completed)
                ],
                // (A change after a comment joins its line, as the web's `cardLines`.)
                vec![once(Said::SetTags), once(Said::Commented)],
                vec![once(Said::SetTags)],
            ]
        );
        assert_eq!(lines[0].entries, 3);
        assert_eq!(lines[0].detail, None);
        assert_eq!(lines[1].detail, None);
        assert_eq!(
            lines[2].detail,
            Some(Detail::Tags {
                text: "+#b \u{2212}#a".into()
            })
        );
        assert_eq!(s.cards[0].folded, 0);
        // Today's say how long ago.
        assert_eq!(lines[0].when.ago.unwrap().count, 10);
    }

    #[test]
    fn moves_name_the_list_and_assignments_the_person() {
        let events = [
            ev(
                "k1",
                NOW - HOUR,
                "bob",
                "t1",
                "moved",
                &json!({ "to": "L2" }),
            ),
            ev(
                "k2",
                NOW - 3.0 * HOUR,
                "bob",
                "t2",
                "moved",
                &json!({ "from": "gone" }),
            ),
            ev(
                "k3",
                NOW - 5.0 * HOUR,
                "bob",
                "t2",
                "assigned",
                &json!({ "field": "assignee", "new": "me" }),
            ),
        ];
        let s = run(&events, &Seen::default(), &BTreeMap::new(), &shared());
        assert_eq!(
            says(&s),
            [
                vec![vec![once(Said::MovedTo {
                    list: Some("Trip".into()),
                    inbox: false
                })]],
                vec![
                    vec![once(Said::MovedFrom {
                        list: None,
                        inbox: false
                    })],
                    vec![once(Said::AssignedYou)],
                ],
            ]
        );
    }
}
