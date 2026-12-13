//! `schema.ts`'s helpers the presentation code reads (the payload types themselves are
//! `ensydo-types`').

/// `schema.ts` `isPersonalOnly`: payload types only ever in the user's personal space
/// (`PERSONAL_ONLY[type] ?? false`).
#[must_use]
pub fn is_personal_only(kind: &str) -> bool {
    matches!(
        kind,
        "key"
            | "settings"
            | "contact"
            | "agent"
            | "placement"
            | "owner"
            | "invited"
            | "expected"
            | "viewLink"
            | "read"
            | "follow"
            | "seen"
            | "looked"
            | "reminderSeen"
            | "device"
            | "notify"
            | "habitPrefs"
            | "habitCategory"
            | "calendar"
            | "filter"
            | "template"
    )
}
