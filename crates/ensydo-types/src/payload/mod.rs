//! The plaintext inside an encrypted record (`packages/kernel/src/data/schema.ts`), JSON, as
//! `parsePayload` returns it: the valibot schema's field order, then, inside `fields` and at any
//! depth below it, the keys a newer client added, in the order they came (`keepUnknown`). Every
//! object type under `fields` keeps those in its `extra`. Unknown keys outside `fields` are
//! dropped, as `v.parse` drops them.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::js::{Hlc, Num, Record};

mod content;
mod empty;
mod item;
mod key;
mod list;
mod log;
mod people;

pub use content::*;
pub use empty::*;
pub use item::*;
pub use key::*;
pub use list::*;
pub use log::*;
pub use people::*;

/// `PAYLOAD_SCHEMA`: the version of the plaintext payload format.
pub const PAYLOAD_SCHEMA: u64 = 4;

/// Keys a newer client added to an object, kept in their order (`keepUnknown`).
pub type Extra = serde_json::Map<String, Value>;

/// `STAMPS` plus `fields` (`stamped()` in schema.ts): an entry (a checklist line, an
/// attachment, a check-in) whose values carry timestamps.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Stamped<F> {
    /// The time of every value in `fields`, unless `ts` has a newer one for it.
    pub t: Hlc,
    /// Newer times of single fields.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub ts: Option<Record<Hlc>>,
    /// The values.
    pub fields: F,
    /// Keys a newer client added next to `t` and `fields` (kept, as `keepUnknown` keeps them).
    #[serde(flatten)]
    pub extra: Extra,
}

/// A record payload with `schema`, `STAMPS` and `fields` (most types): the body of a
/// [`Payload`] variant, after its `type`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StampedPayload<F> {
    /// Always [`PAYLOAD_SCHEMA`].
    pub schema: Num<PAYLOAD_SCHEMA>,
    /// The time of every value in `fields`, unless `ts` has a newer one for it.
    pub t: Hlc,
    /// Newer times of single fields.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub ts: Option<Record<Hlc>>,
    /// The values.
    pub fields: F,
}

/// `PayloadSchema`: every record type, by its `type`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Payload {
    /// `KeyPayloadSchema`
    Key(KeyPayload),
    /// `ListPayloadSchema`
    List(Box<StampedPayload<ListFields>>),
    /// `ItemPayloadSchema`
    Item(Box<StampedPayload<ItemFields>>),
    /// `SectionPayloadSchema`
    Section(Box<StampedPayload<SectionFields>>),
    /// `SettingsPayloadSchema`
    Settings(Box<StampedPayload<SettingsFields>>),
    /// `ContactPayloadSchema`
    Contact(Box<StampedPayload<ContactFields>>),
    /// `PlacementPayloadSchema`
    Placement(Box<StampedPayload<PlacementFields>>),
    /// `OwnerPayloadSchema`
    Owner(Box<StampedPayload<OwnerFields>>),
    /// `InvitedPayloadSchema`
    Invited(Box<StampedPayload<InvitedFields>>),
    /// `ExpectedPayloadSchema`
    Expected(Box<StampedPayload<ExpectedFields>>),
    /// `InviteTimesPayloadSchema`
    InviteTimes(Box<StampedPayload<InviteTimesFields>>),
    /// `ViewLinkPayloadSchema`
    ViewLink(Box<StampedPayload<ViewLinkFields>>),
    /// `MemberPayloadSchema`
    Member(Box<StampedPayload<MemberFields>>),
    /// `AgentPayloadSchema`
    Agent(Box<StampedPayload<AgentFields>>),
    /// `CommentPayloadSchema`
    Comment(Box<StampedPayload<CommentFields>>),
    /// `ReadPayloadSchema`
    Read(Box<StampedPayload<ReadFields>>),
    /// `FollowPayloadSchema`
    Follow(Box<StampedPayload<FollowFields>>),
    /// `NotifyPayloadSchema`
    Notify(Box<StampedPayload<NotifyFields>>),
    /// `ListLayoutPayloadSchema`
    ListLayout(Box<StampedPayload<ListLayoutFields>>),
    /// `SeenPayloadSchema`
    Seen(Box<StampedPayload<SeenFields>>),
    /// `LookedPayloadSchema`
    Looked(Box<StampedPayload<LookedFields>>),
    /// `ReminderSeenPayloadSchema`
    ReminderSeen(Box<StampedPayload<ReminderSeenFields>>),
    /// `DevicePayloadSchema`
    Device(Box<StampedPayload<DeviceFields>>),
    /// `ProfilePayloadSchema`
    Profile(Box<StampedPayload<ProfileFields>>),
    /// `HabitPayloadSchema`
    Habit(Box<StampedPayload<HabitFields>>),
    /// `HabitLogPayloadSchema`
    HabitLog(Box<StampedPayload<HabitLogFields>>),
    /// `HabitPrefsPayloadSchema`
    HabitPrefs(Box<StampedPayload<HabitPrefsFields>>),
    /// `HabitCategoryPayloadSchema`
    HabitCategory(Box<StampedPayload<HabitCategoryFields>>),
    /// `CalendarPayloadSchema`
    Calendar(Box<StampedPayload<CalendarFields>>),
    /// `FilterPayloadSchema`
    Filter(Box<StampedPayload<FilterFields>>),
    /// `TemplatePayloadSchema`
    Template(Box<StampedPayload<TemplateFields>>),
    /// `LogPayloadSchema`
    Log(LogPayload),
}

/// Why a payload didn't parse (`parsePayload`).
#[derive(Debug, thiserror::Error)]
pub enum PayloadError {
    /// Another schema version or an unknown type (`UnsupportedSchemaError`): from a newer
    /// client. Keep the record as it is for a later version.
    #[error("unsupported payload: {0}")]
    Unsupported(String),
    /// Not a valid payload.
    #[error("invalid payload: {0}")]
    Invalid(#[from] serde_json::Error),
}

/// The record types this version knows, as `type` says them.
pub const PAYLOAD_TYPES: [&str; 32] = [
    "key",
    "list",
    "item",
    "section",
    "settings",
    "contact",
    "placement",
    "owner",
    "invited",
    "expected",
    "inviteTimes",
    "viewLink",
    "member",
    "agent",
    "comment",
    "read",
    "follow",
    "notify",
    "listLayout",
    "seen",
    "looked",
    "reminderSeen",
    "device",
    "profile",
    "habit",
    "habitLog",
    "habitPrefs",
    "habitCategory",
    "calendar",
    "filter",
    "template",
    "log",
];

/// `parsePayload`: a record's plaintext JSON as a [`Payload`], each null field that has an empty
/// value with that ([`fill_empty`]).
///
/// # Errors
/// [`PayloadError::Unsupported`] for another schema version or an unknown type (a newer
/// client's: keep the record), [`PayloadError::Invalid`] for anything else that doesn't parse,
/// timestamps more than a year ahead of `now` (ms, TS's `Date.now()`) included.
pub fn parse_payload(json: &str, now: i64) -> Result<Payload, PayloadError> {
    let mut raw: Value = serde_json::from_str(json)?;
    if let Some(schema) = raw.get("schema").and_then(Value::as_f64) {
        #[expect(
            clippy::cast_precision_loss,
            reason = "PAYLOAD_SCHEMA is a small integer: exact in f64"
        )]
        let ours = PAYLOAD_SCHEMA as f64;
        if schema.to_bits() != ours.to_bits() {
            return Err(PayloadError::Unsupported(format!("schema {schema}")));
        }
    }
    let kind = raw.get("type");
    if !kind
        .and_then(Value::as_str)
        .is_some_and(|t| PAYLOAD_TYPES.contains(&t))
    {
        let shown = kind.map_or_else(|| "undefined".to_owned(), Value::to_string);
        return Err(PayloadError::Unsupported(format!("type {shown}")));
    }
    if let Value::Object(payload) = &mut raw {
        fill_empty(payload);
    }
    let _ahead = crate::js::hlc::Ahead::of(now);
    Ok(serde_json::from_value(raw)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 2025-09-09, a little after the wall time of the timestamps below.
    const NOW: i64 = 1_757_400_000_000;

    fn with_t(t: &str) -> String {
        format!(
            r#"{{"type":"section","schema":4,"t":"{t}","ts":{{"name":"{t}"}},"fields":{{"name":"n","order":"a"}}}}"#
        )
    }

    #[test]
    fn timestamps_are_hlcs_not_far_ahead() {
        let wall = |ms: i64| {
            let mut digits = String::new();
            let mut n = ms;
            for _ in 0..9 {
                let d = u32::try_from(n % 36).unwrap_or(0);
                digits.insert(0, char::from_digit(d, 36).unwrap_or('0'));
                n /= 36;
            }
            format!("{digits}000dev1")
        };
        let day = 86_400_000;
        assert!(parse_payload(&with_t(&wall(NOW + 30 * day)), NOW).is_ok());
        assert!(parse_payload(&with_t(&wall(NOW + 366 * day)), NOW).is_ok());
        for bad in [
            "not-an-hlc".to_owned(),
            "0mfxb1ib5000".to_owned(),
            format!("0mfxb1ib5000{}", "a".repeat(33)),
            "0mfxb1ib5000Dev1".to_owned(),
            wall(NOW + 366 * day + 1),
            wall(NOW + 400 * day),
        ] {
            assert!(
                matches!(
                    parse_payload(&with_t(&bad), NOW),
                    Err(PayloadError::Invalid(_))
                ),
                "{bad}"
            );
        }
        let bad_ts = r#"{"type":"section","schema":4,"t":"0mfxb1ib5000dev1","ts":{"name":"zzzzzzzzzzzzzaa"},"fields":{"name":"n","order":"a"}}"#;
        assert!(parse_payload(bad_ts, NOW).is_err());
        // The limit holds only inside parse_payload.
        assert!(serde_json::from_str::<Hlc>(r#""zzzzzzzzzzzzzaa""#).is_ok());
    }

    #[test]
    fn another_schema_or_type_is_unsupported() {
        for json in [
            r#"{"type":"item","schema":5,"t":"0mfxb1ib5000dev1","fields":{}}"#,
            r#"{"type":"gadget","schema":4}"#,
            r#"{"schema":4}"#,
        ] {
            assert!(
                matches!(parse_payload(json, NOW), Err(PayloadError::Unsupported(_))),
                "{json}"
            );
        }
    }

    #[test]
    fn a_broken_payload_is_invalid() {
        for json in [
            r#"{"type":"item","schema":4,"t":"0mfxb1ib5000dev1","fields":{"order":"a"}}"#,
            r#"{"type":"list","schema":"4","t":"0mfxb1ib5000dev1","fields":{"name":"n","order":"a"}}"#,
            "[",
        ] {
            assert!(
                matches!(parse_payload(json, NOW), Err(PayloadError::Invalid(_))),
                "{json}"
            );
        }
    }

    #[test]
    fn habit_reminders_are_times_and_at_most_one_an_hour() {
        let prefs = |times: &[String]| {
            let times = serde_json::to_string(times).unwrap_or_default();
            parse_payload(
                &format!(
                    r#"{{"type":"habitPrefs","schema":4,"t":"0mfxb1ib5000dev1","fields":{{"habit":"h","reminders":{times}}}}}"#
                ),
                NOW,
            )
        };
        let hourly: Vec<String> = (0..24).map(|h| format!("{h:02}:00")).collect();
        assert!(prefs(&hourly).is_ok());
        // tCostquF: a 25th time is more than a routine takes.
        let mut more = hourly.clone();
        more.push("23:30".to_owned());
        assert!(matches!(prefs(&more), Err(PayloadError::Invalid(_))));
        assert!(matches!(
            prefs(&["24:00".to_owned()]),
            Err(PayloadError::Invalid(_))
        ));
    }

    #[test]
    fn unknown_keys_outside_fields_are_dropped() {
        let p = parse_payload(
            r#"{"type":"section","schema":4,"t":"0mfxb1ib5000dev1","fields":{"name":"n","order":"a"},"z":1}"#,
            NOW,
        );
        assert_eq!(
            serde_json::to_string(&p.unwrap()).unwrap(),
            r#"{"type":"section","schema":4,"t":"0mfxb1ib5000dev1","fields":{"name":"n","order":"a"}}"#
        );
    }

    /// valibot's `v.optional(x)` refuses `null` (only `v.nullable` takes it): a payload with
    /// `null` there is invalid in TS, so it must be here.
    #[test]
    fn null_where_ts_only_has_optional_is_refused() {
        let parse = |type_: &str, fields: &str| {
            parse_payload(
                &format!(
                    r#"{{"type":"{type_}","schema":4,"t":"0mfxb1ib5000dev1","fields":{fields}}}"#
                ),
                NOW,
            )
        };
        let item = |extra: &str| parse("item", &format!(r#"{{"title":"t","order":"a"{extra}}}"#));
        // A missing key is fine; so is `null` where TS has `v.nullable`.
        assert!(item("").is_ok());
        assert!(item(r#","body":"text""#).is_ok());
        assert!(item(r#","completedAt":null,"deletedAt":null"#).is_ok());
        // `occurrence: v.optional(…)` refuses `null`, as do the other plain optionals without an
        // empty value (`empty_value`; tests/fixtures.rs has those with one).
        for extra in [
            r#","occurrence":null"#,
            r#","checklist":null"#,
            r#","formerIds":null"#,
        ] {
            assert!(
                matches!(item(extra), Err(PayloadError::Invalid(_))),
                "{extra}"
            );
        }
        for (type_, fields) in [
            ("list", r#"{"name":"n","order":"a","inbox":null}"#),
            (
                "contact",
                r#"{"userId":"u","publicKey":"k","verified":null}"#,
            ),
            ("habitPrefs", r#"{"habit":"h","order":null}"#),
        ] {
            assert!(
                matches!(parse(type_, fields), Err(PayloadError::Invalid(_))),
                "{type_} {fields}"
            );
        }
        assert!(parse("list", r#"{"name":"n","order":"a","color":null}"#).is_ok());
    }
}
