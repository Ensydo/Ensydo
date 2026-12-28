//! What a shell's driver loop relies on (crates/docs/core-pattern.md): each refused call is its
//! own error, and says by it whether the request is still open.
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use ensydo_core_uniffi::{Core, CoreError, Message};
use serde_json::Value;

const START: &str = r#"{"feature":"screens","event":"start","now":1797395400000,
    "zone":"America/New_York","me":"u1","inboxName":"Inbox",
    "language":{"language":"en","dayFirst":false}}"#;

/// The one storage request in `m`, beside the one for the spaces.
fn asked(m: &Message) -> u32 {
    let v: Value = serde_json::from_str(&m.json).unwrap();
    let id = v
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["effect"]["effect"] == "storage" && r["effect"]["key"] != "spaces")
        .unwrap_or_else(|| panic!("no storage request: {v}"));
    u32::try_from(id["id"].as_u64().unwrap()).unwrap()
}

#[test]
fn an_answer_that_cant_be_read_leaves_the_request_open() {
    let core = Core::new();
    let id = asked(&core.update(START, Vec::new()).unwrap());
    let unread = core.resolve(id, r#"{"answer":"nope"}"#, Vec::new());
    assert!(matches!(unread, Err(CoreError::Decode { .. })));
    // As the contract says to: `failed` instead, and the core goes on.
    let failed = r#"{"answer":"failed","message":"unreadable"}"#;
    asked(&core.resolve(id, failed, Vec::new()).unwrap());
}

#[test]
fn an_answer_is_taken_once_and_only_of_its_kind() {
    let core = Core::new();
    let id = asked(&core.update(START, Vec::new()).unwrap());
    let none = r#"{"answer":"meta","value":null}"#;
    let all = asked(&core.resolve(id, none, Vec::new()).unwrap());
    assert!(matches!(
        core.resolve(id, none, Vec::new()),
        Err(CoreError::UnknownRequest { id: i }) if i == id
    ));
    assert!(matches!(
        core.resolve(all, none, Vec::new()),
        Err(CoreError::WrongAnswer { id: i }) if i == all
    ));
    // Its flow ended with it.
    assert!(matches!(
        core.resolve(all, none, Vec::new()),
        Err(CoreError::UnknownRequest { id: i }) if i == all
    ));
    // The core still works.
    core.update(START, Vec::new()).unwrap();
}

#[test]
fn what_isnt_an_event_a_seed_or_a_screen_is_refused() {
    let core = Core::new();
    assert!(matches!(
        core.update(r#"{"feature":"nope"}"#, Vec::new()),
        Err(CoreError::Decode { .. })
    ));
    assert!(matches!(
        core.screen(r#"{"screen":"nope"}"#),
        Err(CoreError::Decode { .. })
    ));
    assert!(Core::with_seed(vec![1; 32]).is_ok());
    for bytes in [0, 31, 33] {
        assert!(matches!(
            Core::with_seed(vec![1; bytes]),
            Err(CoreError::Decode { .. })
        ));
    }
}
