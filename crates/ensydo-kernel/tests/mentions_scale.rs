//! A long note is read for its links in one go (dWSuNya2): it can be somebody else's, in a shared
//! list, and each of these would take from seconds to minutes if every link in it looked back at
//! the text before it. It reads the clock, which the kernel itself never does.
#![expect(
    clippy::disallowed_types,
    clippy::disallowed_methods,
    reason = "a scale check times itself"
)]
use std::time::Instant;

use ensydo_kernel::mentions::Mentions;
use ensydo_kernel::view::ViewData;
use serde_json::json;

#[test]
fn a_long_note_of_links_is_read_in_one_go() {
    let size = 400_000;
    let host = "x".repeat(size / 2);
    for body in [
        format!("https://x{}", "/t/a.".repeat(size / 5)),
        "/t/a.".repeat(size / 5),
        format!("[a](x.example{}", "/t/a.".repeat(size / 5)),
        format!("https://{host}{}", "/t/a.".repeat(size / 10)),
        "https://x/t/a.".repeat(size / 14),
        "https://x/t/".repeat(size / 12),
        "://".repeat(size / 3),
        format!("https://x/t/a{}", "_".repeat(size)),
    ] {
        let what: String = body.chars().take(20).collect();
        let mut view = ViewData::default();
        let task = json!({ "id": "x", "body": body });
        view.tasks
            .insert("x".into(), task.as_object().cloned().unwrap_or_default());
        let began = Instant::now();
        assert!(Mentions::default().read(&view, 1));
        let took = began.elapsed();
        assert!(took.as_millis() < 1000, "{what}: {took:?}");
    }
}
