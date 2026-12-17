//! Settings › Devices, checked against the web's `deviceLabel`, `isMobileDevice` and `timeAgo`
//! (`fixtures/devices.fixture.json`, written by `apps/web/src/lib/rust-devices-fixtures.test.ts`):
//! the core's rows, worded in English as the shells word them, read as the web's.
// @feature:account.logout-others
#![cfg(feature = "screens")]

use ensydo_core::ago::{Ago, AgoUnit, ago};
use ensydo_core::features::account::SessionInfo;
use ensydo_core::features::account::devices::{DeviceName, device_name, devices};
use serde_json::Value;

/// The web's English messages for a device (`device_*`).
fn label(name: &DeviceName) -> String {
    let browser = |b: &Option<String>| b.clone().unwrap_or_else(|| "Browser".into());
    match name {
        DeviceName::Unknown => "Unknown device".into(),
        DeviceName::App => "Android app".into(),
        DeviceName::Cli => "Command line".into(),
        DeviceName::Extension { browser: b } => format!("{} extension", browser(b)),
        DeviceName::Browser { browser: b, os } => match os {
            Some(os) => format!("{} on {os}", browser(b)),
            None => browser(b),
        },
    }
}

/// `Intl.RelativeTimeFormat('en', { numeric: 'always' })`, and `time_just_now` for none.
fn words(a: Option<Ago>) -> String {
    let Some(Ago { count: n, unit }) = a else {
        return "just now".into();
    };
    let one = match unit {
        AgoUnit::Minute => "minute",
        AgoUnit::Hour => "hour",
        AgoUnit::Day => "day",
    };
    format!("{n} {one}{} ago", if n == 1 { "" } else { "s" })
}

const FIXTURE: &str = include_str!("../fixtures/devices.fixture.json");

#[test]
fn devices_are_named_as_the_web_names_them() {
    let f: Value = serde_json::from_str(FIXTURE).unwrap();
    let now = f["now"].as_i64().unwrap();
    let agents = f["agents"].as_array().unwrap();
    assert!(agents.len() > 15);
    for (i, case) in agents.iter().enumerate() {
        let ua = case["ua"].as_str();
        assert_eq!(label(&device_name(ua)), case["label"], "{ua:?}");
        // The row's icon, through the list itself.
        let s = SessionInfo {
            id: i.to_string(),
            created_at: String::new(),
            last_seen_at: String::new(),
            user_agent: ua.map(Into::into),
            current: false,
            api_key_id: None,
        };
        let list = devices(&[s], now);
        assert_eq!(
            list.rows[0].mobile,
            case["mobile"].as_bool().unwrap(),
            "{ua:?}"
        );
    }
}

#[test]
fn times_ago_read_as_the_web_reads_them() {
    let f: Value = serde_json::from_str(FIXTURE).unwrap();
    let now = f["now"].as_f64().unwrap();
    for case in f["times"].as_array().unwrap() {
        let iso = case["iso"].as_str().unwrap();
        assert_eq!(words(ago(iso, now)), case["ago"], "{iso}");
    }
}
