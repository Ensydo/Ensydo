//! `may_match` says whether `match_texts` can find a text whatever the others are: exactly when
//! it finds the text searched alone (with typos tried when it alone has every word without).

use ensydo_kernel::tasks::{match_texts, may_match, search_text};
use serde_json::json;

#[test]
fn may_match_is_finding_the_text_alone() {
    let titles = [
        "Buy milk",
        "Call the plumber about the kitchen",
        "Changed 12",
        "Straße fegen",
        "Review quarterly numbers",
        "",
    ];
    let queries = [
        "milk",
        "buy milk",
        "plumbr",
        "kitchen plumber",
        "chnaged",
        "changed 1",
        "strasse",
        "quartely numbers",
        "nothing here",
        "a",
        "   ",
    ];
    for title in titles {
        let task = json!({ "title": title, "notes": "", "checklist": [], "comments": [] });
        let text = search_text(task.as_object().unwrap_or(&serde_json::Map::new()));
        for query in queries {
            let (found, _) = match_texts(&[&text], query);
            assert_eq!(
                may_match(&text, query),
                !found.is_empty(),
                "{title:?} for {query:?}"
            );
        }
    }
}
