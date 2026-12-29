//! `sync::transport` as data, against what `transport.ts`'s `fetchTransport` does (its tests,
//! `sync/transport.test.ts`, run the same code through the WASM shim).
#![cfg(test)]

use ensydo_kernel::sync::engine::EngineError;
use ensydo_kernel::sync::transport::{
    Body, FileRef, Method, TransportError, UPLOAD_PAUSE, UPLOAD_RETRIES, Upload, UploadStep,
    Uploads, copy_request, delete_request, encode_uri_component, failure, forget_request,
    get_request, missing_answer, missing_request, pull_request, push_request, put_request, sent,
    sync_answer, transient,
};
use ensydo_types::protocol::{ForgetRequest, PullResponse, PushRequest, SYNC_PROTOCOL};
use serde_json::{Value, json};

fn http(status: u16) -> TransportError {
    TransportError::Http { status, code: None }
}

fn net() -> TransportError {
    TransportError::Network("Failed to fetch".into())
}

/// The body's MessagePack as JSON, keys in the order they were written.
fn wire_json(body: &Body) -> Value {
    let Body::Bytes(b) = body else {
        panic!("not bytes: {body:?}")
    };
    ensydo_types::wire::decode_wire(b).unwrap()
}

#[test]
fn encodes_uri_components_as_js() {
    assert_eq!(encode_uri_component("aZ09-_.!~*'()"), "aZ09-_.!~*'()");
    assert_eq!(
        encode_uri_component("a b/c?d&e=f#"),
        "a%20b%2Fc%3Fd%26e%3Df%23"
    );
    assert_eq!(encode_uri_component("é€😀"), "%C3%A9%E2%82%AC%F0%9F%98%80");
}

#[test]
fn sync_requests_carry_the_protocol_in_tss_order() {
    let pull = pull_request(&[("s".into(), 7)], Some("e1"), &[]).unwrap();
    assert_eq!(
        (pull.method, pull.path.as_str()),
        (Method::Post, "/sync/pull")
    );
    assert_eq!(
        pull.headers,
        [
            ("content-type", "application/msgpack".to_owned()),
            ("accept", "application/msgpack".to_owned())
        ]
    );
    let body = wire_json(&pull.body);
    assert_eq!(
        body,
        json!({ "protocol": SYNC_PROTOCOL, "cursors": { "s": 7 }, "epoch": "e1" })
    );
    let keys: Vec<&String> = body.as_object().unwrap().keys().collect();
    assert_eq!(keys, ["protocol", "cursors", "epoch"]);
    // No epoch, or an empty one (TS's `epoch ? …`): left out.
    for epoch in [None, Some("")] {
        let pull = pull_request(&[], epoch, &[]).unwrap();
        assert_eq!(
            wire_json(&pull.body),
            json!({ "protocol": SYNC_PROTOCOL, "cursors": {} })
        );
    }
    // Asked about only when a push's answer never came: an older server's pull stays the same.
    let pull = pull_request(&[], None, &["p1".into()]).unwrap();
    assert_eq!(
        wire_json(&pull.body),
        json!({ "protocol": SYNC_PROTOCOL, "cursors": {}, "pushed": ["p1"] })
    );
    // `{ ...request, protocol }`: the request's keys, then the protocol.
    let push: PushRequest =
        serde_json::from_value(json!({ "records": [], "purges": [], "delete_spaces": ["x"] }))
            .unwrap();
    let body = wire_json(&push_request(&push).unwrap().body);
    let keys: Vec<&String> = body.as_object().unwrap().keys().collect();
    assert_eq!(keys, ["records", "purges", "delete_spaces", "protocol"]);
    assert_eq!(body["protocol"], SYNC_PROTOCOL);
    // The records push (`push({ records })`) has no deletions, and TS's body no keys for them.
    let push: PushRequest = serde_json::from_value(json!({ "records": [] })).unwrap();
    let body = wire_json(&push_request(&push).unwrap().body);
    let keys: Vec<&String> = body.as_object().unwrap().keys().collect();
    assert_eq!(keys, ["records", "protocol"]);
    let push: PushRequest =
        serde_json::from_value(json!({ "records": [], "push_id": "p1" })).unwrap();
    let body = wire_json(&push_request(&push).unwrap().body);
    assert_eq!(
        body,
        json!({ "records": [], "push_id": "p1", "protocol": SYNC_PROTOCOL })
    );
    let forget: ForgetRequest =
        serde_json::from_value(json!({ "records": [], "tombstones": 3 })).unwrap();
    let req = forget_request(&forget).unwrap();
    assert_eq!(req.path, "/sync/forget");
    assert_eq!(
        wire_json(&req.body),
        json!({ "records": [], "tombstones": 3, "protocol": SYNC_PROTOCOL })
    );
}

/// What a sync failed with names the server's code where the server refused it, for the shells'
/// limit and update notices (`syncLimitNotice(err.code)`).
#[test]
fn an_engine_error_names_the_servers_code() {
    let refused = |status, body: &[u8]| EngineError::from(failure(status, body));
    assert_eq!(
        refused(413, br#"{"error":"storage_full"}"#).http_code(),
        Some("storage_full")
    );
    assert_eq!(
        refused(426, br#"{"error":"update"}"#).http_code(),
        Some("update")
    );
    assert_eq!(refused(502, b"<html>").http_code(), None);
    assert_eq!(
        EngineError::Transport(TransportError::Http {
            status: 413,
            code: Some(String::new())
        })
        .http_code(),
        None
    );
    assert_eq!(EngineError::from(net()).http_code(), None);
    assert_eq!(EngineError::Locked.http_code(), None);
}

#[test]
fn failed_answers_carry_the_servers_error_code() {
    assert_eq!(
        failure(413, br#"{"error":"storage_full"}"#),
        TransportError::Http {
            status: 413,
            code: Some("storage_full".into())
        }
    );
    // Not JSON, no `error`, or not a string: the status alone.
    for body in [
        &b"<html>"[..],
        br#"{"message":"x"}"#,
        br#"{"error":3}"#,
        b"null",
        b"",
    ] {
        assert_eq!(failure(502, body), http(502));
    }
    assert_eq!(
        failure(413, br#"{"error":"storage_full"}"#).to_string(),
        "HTTP 413 storage_full"
    );
    assert_eq!(http(502).to_string(), "HTTP 502");
    assert_eq!(sync_answer::<PullResponse>(426, b"{}"), Err(http(426)));
    assert!(matches!(
        sync_answer::<PullResponse>(200, b"\xc1"),
        Err(TransportError::Other(_))
    ));
    assert_eq!(sent(204, b""), Ok(()));
    assert_eq!(sent(404, b""), Err(http(404)));
}

#[test]
fn only_what_may_pass_by_itself_is_transient() {
    assert!(transient(&net()));
    for status in [500, 502, 503, 504, 408, 429] {
        assert!(transient(&http(status)), "{status}");
    }
    for status in [400, 402, 403, 404, 409, 413, 426] {
        assert!(!transient(&http(status)), "{status}");
    }
    assert!(!transient(&TransportError::Other("bug".into())));
}

#[test]
fn file_requests_as_fetch_transport_sends_them() {
    let put = put_request("s 1", "f/1", "i&2", vec![1, 2, 3]);
    assert_eq!(put.method, Method::Put);
    assert_eq!(put.path, "/spaces/s%201/files/f%2F1?item=i%262");
    assert_eq!(
        put.headers,
        [("content-type", "application/octet-stream".to_owned())]
    );
    assert_eq!(put.body, Body::Bytes(vec![1, 2, 3]));
    let get = get_request("s", "f");
    assert_eq!(
        (get.method, get.path.as_str(), &get.body),
        (Method::Get, "/spaces/s/files/f", &Body::None)
    );
    assert_eq!(delete_request("s", "f").method, Method::Delete);
    let from = FileRef {
        space: "a".into(),
        id: "f".into(),
    };
    let same = copy_request(&from, "b", "i", None).unwrap();
    assert_eq!(same.path, "/spaces/b/files/f/copy");
    assert_eq!(same.body, Body::Text(r#"{"from":"a","item":"i"}"#.into()));
    let renamed = copy_request(&from, "a", "i", Some("g")).unwrap();
    assert_eq!(renamed.path, "/spaces/a/files/g/copy");
    assert_eq!(
        renamed.body,
        Body::Text(r#"{"from":"a","item":"i","source":"f"}"#.into())
    );
    // `to.id` the same as the source's: no `source`.
    let explicit = copy_request(&from, "b", "i", Some("f")).unwrap();
    assert_eq!(explicit.body, same.body);
}

#[test]
fn missing_files_and_an_older_server() {
    let files = vec![
        FileRef {
            space: "s".into(),
            id: "a".into(),
        },
        FileRef {
            space: "s".into(),
            id: "b".into(),
        },
    ];
    let req = missing_request(&files).unwrap();
    assert_eq!(
        (req.method, req.path.as_str()),
        (Method::Post, "/files/missing")
    );
    assert_eq!(
        req.body,
        Body::Text(r#"{"files":[{"space":"s","id":"a"},{"space":"s","id":"b"}]}"#.into())
    );
    assert_eq!(missing_answer(404, b"", &files), Ok(files.clone()));
    assert_eq!(
        missing_answer(200, br#"{"missing":[{"space":"s","id":"b"}]}"#, &files),
        Ok(files[1..].to_vec())
    );
    // The status only: TS reads no code here.
    assert_eq!(
        missing_answer(500, br#"{"error":"x"}"#, &files),
        Err(http(500))
    );
}

/// Runs an upload's tries against `outcomes` (the last one repeats) from `now`, with no time
/// passing but the waits. Returns the steps and the tries made.
fn upload(
    uploads: &mut Uploads,
    outcomes: &[Result<(), TransportError>],
    now: &mut i64,
    offline: bool,
) -> (Vec<UploadStep>, usize) {
    let mut tries = Upload::default();
    let mut steps = Vec::new();
    loop {
        let n = steps.len();
        let outcome = outcomes[n.min(outcomes.len() - 1)].clone();
        let step = tries.after(uploads, outcome, *now, offline);
        steps.push(step.clone());
        match step {
            UploadStep::Wait(ms) => *now += i64::try_from(ms).unwrap(),
            _ => return (steps, n + 1),
        }
    }
}

#[test]
fn an_upload_tries_again_after_what_may_pass() {
    let mut now = 1_000_000;
    let mut u = Uploads::default();
    let (steps, n) = upload(&mut u, &[Err(net()), Ok(())], &mut now, false);
    assert_eq!(
        (steps, n),
        (vec![UploadStep::Wait(1_000), UploadStep::Stored], 2)
    );
    let (_, n) = upload(&mut u, &[Err(http(502)), Ok(())], &mut now, false);
    assert_eq!(n, 2);
    // Waits longer each time, under half a minute in all; then fails with the last error.
    let (steps, n) = upload(&mut u, &[Err(http(502))], &mut now, false);
    assert_eq!(n, UPLOAD_RETRIES.len() + 1);
    let waits: Vec<u64> = steps
        .iter()
        .filter_map(|s| match s {
            UploadStep::Wait(ms) => Some(*ms),
            _ => None,
        })
        .collect();
    assert_eq!(waits, UPLOAD_RETRIES);
    assert!(waits.windows(2).all(|w| w[0] < w[1]));
    assert!(waits.iter().sum::<u64>() < 30_000);
    assert_eq!(steps.last(), Some(&UploadStep::Fail(http(502))));
}

#[test]
fn a_409_counts_as_stored_only_on_a_retry() {
    let mut now = 0;
    let mut u = Uploads::default();
    let (steps, n) = upload(&mut u, &[Err(http(502)), Err(http(409))], &mut now, false);
    assert_eq!((steps.last(), n), (Some(&UploadStep::Stored), 2));
    let (steps, n) = upload(&mut u, &[Err(http(409)), Ok(())], &mut now, false);
    assert_eq!((steps.last(), n), (Some(&UploadStep::Fail(http(409))), 1));
}

#[test]
fn a_refusal_is_never_tried_again() {
    for status in [413, 403, 402, 400, 404] {
        let (steps, n) = upload(
            &mut Uploads::default(),
            &[Err(http(status)), Ok(())],
            &mut 0,
            false,
        );
        assert_eq!((steps, n), (vec![UploadStep::Fail(http(status))], 1));
    }
    let other = TransportError::Other("bug".into());
    let (steps, _) = upload(
        &mut Uploads::default(),
        &[Err(other.clone())],
        &mut 0,
        false,
    );
    assert_eq!(steps, [UploadStep::Fail(other)]);
}

#[test]
fn offline_fails_at_once() {
    let mut u = Uploads::default();
    let (steps, n) = upload(&mut u, &[Err(net()), Ok(())], &mut 0, true);
    assert_eq!((steps, n), (vec![UploadStep::Fail(net())], 1));
    // Online again: tries again as usual (offline didn't start a pause).
    assert_eq!(u, Uploads::default());
    let (_, n) = upload(&mut u, &[Err(net()), Ok(())], &mut 0, false);
    assert_eq!(n, 2);
}

#[test]
fn after_one_upload_spent_its_retries_the_next_get_one_try_until_the_pause_ends() {
    let mut now = 5_000;
    let mut u = Uploads::default();
    let (_, n) = upload(&mut u, &[Err(http(502))], &mut now, false);
    assert_eq!(n, UPLOAD_RETRIES.len() + 1);
    let spent = now;
    assert_eq!(u.failing_until, spent + UPLOAD_PAUSE);
    for _ in 0..3 {
        let (steps, n) = upload(&mut u, &[Err(http(502))], &mut now, false);
        assert_eq!((steps, n), (vec![UploadStep::Fail(http(502))], 1));
        assert_eq!(now, spent, "no time spent waiting");
    }
    // After the pause, retries again.
    now = u.failing_until;
    let (_, n) = upload(&mut u, &[Err(http(502))], &mut now, false);
    assert_eq!(n, UPLOAD_RETRIES.len() + 1);
}

#[test]
fn a_success_ends_the_pause_at_once() {
    let mut now = 0;
    let mut u = Uploads::default();
    upload(&mut u, &[Err(http(502))], &mut now, false);
    assert!(u.failing_until > now);
    let (steps, n) = upload(&mut u, &[Ok(())], &mut now, false);
    assert_eq!((steps, n), (vec![UploadStep::Stored], 1));
    assert_eq!(u.failing_until, 0);
    let (_, n) = upload(&mut u, &[Err(http(502)), Ok(())], &mut now, false);
    assert_eq!(n, 2);
}
