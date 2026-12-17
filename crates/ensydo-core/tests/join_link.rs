//! Join links, checked against the web's `parseJoinLink` (`fixtures/join-links.fixture.json`,
//! written by `apps/web/src/lib/rust-join-link-fixtures.test.ts`).
// @feature:account.sign-up-invite-only
#![cfg(feature = "screens")]

use ensydo_core::features::account::join_link::join_link;
use serde_json::Value;

#[test]
fn join_links_read_as_the_web_reads_them() {
    let fixture: Value =
        serde_json::from_str(include_str!("../fixtures/join-links.fixture.json")).unwrap();
    let links = fixture["links"].as_array().unwrap();
    assert!(links.len() > 20);
    for case in links {
        let url = case["url"].as_str().unwrap();
        let got = serde_json::to_value(join_link(url)).unwrap();
        assert_eq!(got, case["link"], "{url}");
    }
}
