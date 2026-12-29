//! `decode_answer` reads every body as `decode_wire` does: the same values, and an error for the
//! same bodies.
#![expect(
    clippy::indexing_slicing,
    clippy::panic,
    clippy::unwrap_used,
    reason = "a test fails by panicking"
)]

use std::fmt::Debug;

use ensydo_types::protocol::{ForgetResponse, PullResponse, PushResponse};
use ensydo_types::wire::{decode_answer, decode_wire};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

/// Both readers on one body: whether it was read.
#[track_caller]
fn same<T: DeserializeOwned + PartialEq + Debug>(body: &[u8]) -> bool {
    match (decode_wire::<T>(body), decode_answer::<T>(body)) {
        (Ok(wire), Ok(answer)) => {
            assert_eq!(wire, answer, "{body:02x?}");
            true
        }
        (Err(_), Err(_)) => false,
        (wire, answer) => panic!("{wire:?}\nbut {answer:?}\nfor {body:02x?}"),
    }
}

/// `value` as MessagePack; `"bin:…"` is bytes, `"ext"` an extension value.
fn pack(value: &Value, out: &mut Vec<u8>) {
    match value {
        Value::String(s) if s == "ext" => out.extend([0xd4, 1, 2]),
        Value::String(s) if s.starts_with("bin:") => {
            out.extend([0xc4, u8::try_from(s.len() - 4).unwrap()]);
            out.extend(&s.as_bytes()[4..]);
        }
        Value::Array(list) => {
            out.push(0xdc);
            out.extend(u16::try_from(list.len()).unwrap().to_be_bytes());
            list.iter().for_each(|v| pack(v, out));
        }
        Value::Object(map) => {
            out.push(0xde);
            out.extend(u16::try_from(map.len()).unwrap().to_be_bytes());
            for (k, v) in map {
                pack(&json!(k), out);
                pack(v, out);
            }
        }
        plain => out.extend(rmp_serde::to_vec(plain).unwrap()),
    }
}

fn packed(value: &Value) -> Vec<u8> {
    let mut out = Vec::new();
    pack(value, &mut out);
    out
}

fn record(id: &str, seq: u64) -> Value {
    json!({
        "space_id": "s1", "id": id, "key_id": "s1:3", "ciphertext": "bin:\u{1}abc", "seq": seq,
    })
}

fn pull() -> Value {
    json!({
        "spaces": [
            { "id": "s1", "kind": "list", "role": "owner", "members": 3 },
            { "id": "s2", "kind": "personal", "role": "editor", "members": 1, "membersTag": "t",
              "owner": "u", "rekey": "r", "deleted": ["d"], "pendingReady": true, "inbox": "i" },
        ],
        "records": [record("a", 1), record("b", 70_000), record("ü", 1 << 40)],
        "purged": [{ "space_id": "s1", "id": "c", "seq": 200 }],
        "cursors": { "s1": 300, "s2": 5_000_000_000_u64 },
        "more": true,
        "epoch": "e1",
        "restart": true,
        "shares": "x",
        "identity": 2,
        "trash": false,
        "pushed": [{ "push_id": "p1", "accepted": [{ "space_id": "s1", "id": "a", "seq": 9 }] }],
    })
}

fn push() -> Value {
    json!({
        "accepted": [{ "space_id": "s1", "id": "a", "seq": 9 }],
        "conflicts": [record("b", 70_000)],
        "purged": [{ "space_id": "s1", "id": "c", "seq": 200 }],
        "deleted_spaces": ["s3"],
        "refused": ["s4"],
        "full": [],
        "paused": null,
    })
}

fn forget() -> Value {
    json!({
        "forgotten": [{ "space_id": "s1", "id": "a" }], "conflicts": [record("b", 70_000)],
    })
}

/// Every place in `value`, each put through `change` alone.
fn each_place(value: &Value, change: &dyn Fn(&mut Value), found: &mut dyn FnMut(Value)) {
    fn paths(v: &Value, at: &str, out: &mut Vec<String>) {
        out.push(at.to_owned());
        match v {
            Value::Array(l) => {
                for (i, v) in l.iter().enumerate() {
                    paths(v, &format!("{at}/{i}"), out);
                }
            }
            Value::Object(m) => {
                for (k, v) in m {
                    paths(v, &format!("{at}/{k}"), out);
                }
            }
            _ => {}
        }
    }
    let mut all = Vec::new();
    paths(value, "", &mut all);
    for path in all {
        let mut changed = value.clone();
        change(changed.pointer_mut(&path).unwrap());
        found(changed);
    }
}

/// `body` as it is, with every place replaced by values of each kind, with fields missing or
/// unknown, cut off everywhere and with changed bytes.
fn check<T: DeserializeOwned + PartialEq + Debug>(body: &Value) {
    let good = packed(body);
    assert!(same::<T>(&good), "{:?}", decode_wire::<T>(&good));

    let mut read = 0;
    let kinds = [
        json!(null),
        json!(true),
        json!(false),
        json!(0),
        json!(-1),
        json!(-40_000),
        json!(255),
        json!(65_536),
        json!(u64::from(u32::MAX) + 1),
        json!(u64::MAX),
        json!(i64::MIN),
        json!(1.0),
        json!(1.5),
        json!(""),
        json!("owner"),
        json!("bin:"),
        json!("bin:owner"),
        json!("ext"),
        json!([]),
        json!([1, 2]),
        json!(["a"]),
        json!([null]),
        json!({}),
        json!({ "a": 1 }),
        json!(["s1", "a", 9]),
        json!(["s1", "a", 9, 9]),
    ];
    for kind in &kinds {
        each_place(body, &|v| *v = kind.clone(), &mut |v| {
            read += usize::from(same::<T>(&packed(&v)));
        });
        each_place(
            body,
            &|v| {
                if let Value::Object(map) = v {
                    map.insert("unknown".to_owned(), kind.clone());
                }
            },
            &mut |v| {
                same::<T>(&packed(&v));
            },
        );
    }
    assert!(read > 0);
    for name in [
        "id",
        "seq",
        "more",
        "spaces",
        "epoch",
        "accepted",
        "forgotten",
        "pushed",
    ] {
        each_place(
            body,
            &|v| {
                if let Value::Object(map) = v {
                    map.remove(name);
                }
            },
            &mut |v| {
                same::<T>(&packed(&v));
            },
        );
    }

    for cut in 0..good.len() {
        assert!(!same::<T>(&good[..cut]));
    }
    let more = [&good[..], &[0xc0]].concat();
    same::<T>(&more);
    for at in 0..good.len() {
        for byte in 0..=255 {
            let mut changed = good.clone();
            changed[at] = byte;
            same::<T>(&changed);
        }
    }
}

#[test]
fn a_pull_reads_the_same() {
    check::<PullResponse>(&pull());
}

#[test]
fn a_push_reads_the_same() {
    check::<PushResponse>(&push());
}

#[test]
fn a_forget_reads_the_same() {
    check::<ForgetResponse>(&forget());
}

/// Two bytes changed at once, places and values from a fixed sequence.
#[test]
fn bodies_with_two_changed_bytes_read_the_same() {
    let mut state = 7_u64;
    let mut next = |below: usize| {
        state = state
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        usize::try_from(state >> 33).unwrap() % below
    };
    let good = packed(&pull());
    for _ in 0..50_000 {
        let mut changed = good.clone();
        for _ in 0..2 {
            let at = next(good.len());
            changed[at] = u8::try_from(next(256)).unwrap();
        }
        same::<PullResponse>(&changed);
    }
}

/// A field given twice, a field's name as a number or bytes.
#[test]
fn odd_maps_read_the_same() {
    let entry = |key: &[u8], value: &[u8]| [key, value].concat();
    let list = packed(&json!([]));
    let rest = entry(&packed(&json!("conflicts")), &list);
    let name = packed(&json!("forgotten"));
    for (n, entries) in [
        (2, [entry(&name, &list), entry(&name, &list)].concat()),
        (1, entry(&packed(&json!("bin:forgotten")), &list)),
        (1, entry(&[0], &list)),
        (2, [entry(&name, &list), entry(&[0xc0], &list)].concat()),
        (
            2,
            [entry(&name, &list), entry(&[0x92, 1, 2], &list)].concat(),
        ),
    ] {
        same::<ForgetResponse>(&[&[0x81 + n][..], &entries, &rest].concat());
    }
}

/// A body nested without end is an error, not a full stack: an answer may nest 64 deep, in a
/// field the core doesn't know too.
#[test]
fn a_deeply_nested_body_is_an_error() {
    let unknown = |depth: usize| {
        let deep = [vec![0x91; depth], vec![0xc0]].concat();
        let list = packed(&json!([]));
        [
            &[0x83][..],
            &packed(&json!("forgotten")),
            &list,
            &packed(&json!("conflicts")),
            &list,
            &packed(&json!("x")),
            &deep,
        ]
        .concat()
    };
    for depth in [0, 1, 10, 60] {
        assert!(same::<ForgetResponse>(&unknown(depth)), "{depth}");
    }
    for depth in [70, 1_000, 2_000_000] {
        let body = unknown(depth);
        assert!(decode_answer::<ForgetResponse>(&body).is_err(), "{depth}");
        assert!(decode_answer::<ForgetResponse>(&body[body.len() - depth - 1..]).is_err());
    }
}

/// A length that's only claimed is an error, and no room is made for it.
#[test]
fn a_claimed_length_is_an_error() {
    for head in [0xdd, 0xdf, 0xc6, 0xdb] {
        assert!(!same::<PullResponse>(&[head, 0xff, 0xff, 0xff, 0xff, 1]));
    }
}
