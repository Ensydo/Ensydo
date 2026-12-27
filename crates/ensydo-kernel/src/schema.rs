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
            | "inviteTimes"
            | "viewLink"
            | "read"
            | "follow"
            | "seen"
            | "looked"
            | "reminderSeen"
            | "device"
            | "notify"
            | "listLayout"
            | "habitPrefs"
            | "habitCategory"
            | "calendar"
            | "filter"
            | "template"
    )
}

#[cfg(test)]
mod tests {
    use super::is_personal_only;
    use crate::merge::MERGE_STRATEGIES;

    /// A new record type says here whether lists may hold it: one missed by
    /// [`is_personal_only`] would be written into a shared list, for its members to read.
    #[test]
    fn only_these_types_live_in_lists() {
        let mut shared: Vec<&str> = MERGE_STRATEGIES
            .iter()
            .map(|(kind, _)| *kind)
            .filter(|kind| !is_personal_only(kind))
            .collect();
        shared.sort_unstable();
        assert_eq!(
            shared,
            [
                "comment", "habit", "habitLog", "item", "list", "member", "profile", "section"
            ]
        );
    }
}
