//! Reset links, checked against the web's `routeLaunch` (`fixtures/reset-links.fixture.json`,
//! written by `apps/web/src/lib/rust-reset-link-fixtures.test.ts`).
// @feature:account.forgot-password
#![cfg(feature = "screens")]

use ensydo_core::features::account::reset_link::reset_link;
use serde_json::Value;

#[test]
fn reset_links_read_as_the_web_reads_them() {
    let fixture: Value =
        serde_json::from_str(include_str!("../fixtures/reset-links.fixture.json")).unwrap();
    let links = fixture["links"].as_array().unwrap();
    assert!(links.len() > 12);
    for case in links {
        let url = case["url"].as_str().unwrap();
        let got = serde_json::to_value(reset_link(url)).unwrap();
        assert_eq!(got, case["link"], "{url}");
    }
}
