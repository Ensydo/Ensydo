//! The page filter's loose match for the shell's own words (`fuzzy.ts` `fuzzyMatches`): what
//! search's commands are found by, worded by the app.

use ensydo_core::screens::list_filter::PageQuery;

/// Whether every word of `query` is in `title` loosely (its letters in order) or in one of
/// `words` as written, both folded: the web's `fuzzyMatches(query, title, words)`. A query of
/// nothing but whitespace matches everything.
#[uniffi::export]
#[must_use]
#[expect(
    clippy::needless_pass_by_value,
    reason = "uniffi hands a Kotlin list over by value"
)]
pub fn fuzzy_matches(query: &str, title: &str, words: Vec<String>) -> bool {
    PageQuery::new(query).texts_match(title, words.iter().map(String::as_str))
}

#[cfg(test)]
mod tests {
    use super::fuzzy_matches;

    #[test]
    fn it_matches_as_the_webs_fuzzy_matches() {
        // Letters in order in the title, across its words, any case and accents.
        assert!(fuzzy_matches("gtd", "Go to Today", vec![]));
        assert!(fuzzy_matches("zu heute", "Zu „Heute“", vec![]));
        assert!(fuzzy_matches("ubersicht", "Übersicht", vec![]));
        // A word not in the title, found as written in the other words, not loosely.
        assert!(fuzzy_matches(
            "complete",
            "Mark as done",
            vec!["complete".into()]
        ));
        assert!(!fuzzy_matches(
            "cmplt",
            "Mark as done",
            vec!["complete".into()]
        ));
        // Every word has to match.
        assert!(!fuzzy_matches("today xyz", "Go to Today", vec![]));
        assert!(fuzzy_matches("  ", "anything", vec![]));
    }
}
