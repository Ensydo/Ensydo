//! Settings › Devices (the web's `DeviceList.svelte` and `apps/web/src/lib/devices.ts`): the
//! account's sessions as the list shows them, worked out here so a native shell only words and
//! draws them. Each row says which device it is (`deviceLabel`'s parts, `isMobileDevice` for the
//! icon), how long ago it was last active and logged in ([`crate::ago`]), and whether
//! it is this device's; [`Devices::others`] is how many "Log out all other devices" ends.
//! Vectors: `fixtures/devices.fixture.json`, written by
//! `apps/web/src/lib/rust-devices-fixtures.test.ts`.

use ensydo_kernel::devices::{Device, device_of, mobile_device};
use serde::{Deserialize, Serialize};

use super::SessionInfo;
use crate::ago::{Ago, ago};

/// The device behind a session (`deviceLabel`'s cases), for the shell to word.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum DeviceName {
    /// No user agent was kept (`device_unknown`).
    Unknown,
    /// The Android app (`device_app`).
    App,
    /// The CLI (`device_cli`).
    Cli,
    /// The browser extension (`device_extension`).
    Extension {
        /// Its browser; `None` for one it couldn't tell (`device_browser`).
        browser: Option<String>,
    },
    /// A browser (`device_on`, or the browser alone without a system).
    Browser {
        /// The browser; `None` for one it couldn't tell (`device_browser`).
        browser: Option<String>,
        /// Its system, if known.
        os: Option<String>,
    },
}

/// One row of the list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceRow {
    /// The session, for [`super::Event::RevokeSession`].
    pub id: String,
    /// Which device it is.
    pub name: DeviceName,
    /// A phone or tablet (the row's icon).
    pub mobile: bool,
    /// This device's session: marked "This device", and its Log out logs this device out.
    pub current: bool,
    /// When it was last used; `None` for just now.
    pub active: Option<Ago>,
    /// When it logged in; `None` for just now.
    pub created: Option<Ago>,
}

/// The list, in the server's order (last used first), as the web's list keeps it.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Devices {
    /// Its rows.
    pub rows: Vec<DeviceRow>,
    /// The other devices "Log out all other devices" ends: not this one, nor API keys' sessions
    /// (they have their own list). Without any, it isn't offered.
    pub others: u64,
}

/// A browser's name, `None` for the generic one the web words as `device_browser`.
fn browser(b: &str) -> Option<String> {
    (b != "Browser").then(|| b.to_owned())
}

/// `deviceLabel`'s case for a stored user agent.
#[must_use]
pub fn device_name(ua: Option<&str>) -> DeviceName {
    let Some(ua) = ua.filter(|u| !u.is_empty()) else {
        return DeviceName::Unknown;
    };
    match device_of(ua) {
        Device::App => DeviceName::App,
        Device::Cli => DeviceName::Cli,
        Device::Extension { browser: b } => DeviceName::Extension {
            browser: browser(b),
        },
        Device::Browser { browser: b, os } => DeviceName::Browser {
            browser: browser(b),
            os: os.map(str::to_owned),
        },
    }
}

/// The list of `sessions` (as `GET /api/sessions` answered) at `now` (ms).
#[must_use]
pub fn devices(sessions: &[SessionInfo], now: i64) -> Devices {
    #[expect(
        clippy::cast_precision_loss,
        reason = "a time in ms is well inside f64's exact integers"
    )]
    let now = now as f64;
    let row = |s: &SessionInfo| DeviceRow {
        id: s.id.clone(),
        name: device_name(s.user_agent.as_deref()),
        mobile: s
            .user_agent
            .as_deref()
            .is_some_and(|ua| !ua.is_empty() && mobile_device(&device_of(ua))),
        current: s.current,
        active: ago(&s.last_seen_at, now),
        created: ago(&s.created_at, now),
    };
    let rows = sessions.iter().map(row).collect();
    let others = sessions
        .iter()
        .filter(|s| !s.current && s.api_key_id.is_none())
        .count() as u64;
    Devices { rows, others }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ago::AgoUnit;

    const NOW: i64 = 1_766_000_000_000;

    fn session(id: &str, ua: Option<&str>, current: bool, key: Option<&str>) -> SessionInfo {
        SessionInfo {
            id: id.into(),
            created_at: "2025-12-01T10:00:00.000Z".into(),
            last_seen_at: "2025-12-17T19:30:00.000Z".into(),
            user_agent: ua.map(Into::into),
            current,
            api_key_id: key.map(Into::into),
        }
    }

    #[test]
    fn rows_keep_the_servers_order_and_api_keys_are_not_others() {
        let list = devices(
            &[
                session("a", Some("Firefox · Android"), false, None),
                session("b", Some("Chrome · Windows"), true, None),
                session("c", Some("CLI"), false, Some("k")),
                session("d", None, false, None),
            ],
            NOW,
        );
        let ids: Vec<_> = list.rows.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, ["a", "b", "c", "d"]);
        assert!(list.rows[1].current);
        assert_eq!(list.others, 2);
    }

    #[test]
    fn rows_name_the_device_and_its_icon() {
        let list = devices(
            &[
                session("a", Some("Firefox · Android"), true, None),
                session("b", Some("Browser"), false, None),
                session("c", Some("Android app"), false, None),
                session("d", Some("Chrome extension"), false, None),
                session("e", Some(""), false, None),
            ],
            NOW,
        );
        let names: Vec<_> = list.rows.iter().map(|r| r.name.clone()).collect();
        assert_eq!(
            names,
            [
                DeviceName::Browser {
                    browser: Some("Firefox".into()),
                    os: Some("Android".into())
                },
                DeviceName::Browser {
                    browser: None,
                    os: None
                },
                DeviceName::App,
                DeviceName::Extension {
                    browser: Some("Chrome".into())
                },
                DeviceName::Unknown,
            ]
        );
        let mobile: Vec<_> = list.rows.iter().map(|r| r.mobile).collect();
        assert_eq!(mobile, [true, false, true, false, false]);
    }

    #[test]
    fn rows_say_how_long_ago() {
        let mut s = session("a", None, true, None);
        s.last_seen_at = "2025-12-17T19:33:00.000Z".into();
        let row = &devices(&[s], NOW).rows[0];
        assert_eq!(row.active, None);
        assert_eq!(
            row.created,
            Some(Ago {
                count: 16,
                unit: AgoUnit::Day
            })
        );
    }

    #[test]
    fn rows_serialize_for_the_shell() {
        let list = devices(&[session("a", Some("Safari · iOS"), true, None)], NOW);
        let json = serde_json::to_value(&list).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "rows": [{
                    "id": "a",
                    "name": { "kind": "browser", "browser": "Safari", "os": "iOS" },
                    "mobile": true,
                    "current": true,
                    "active": { "count": 3, "unit": "minute" },
                    "created": { "count": 16, "unit": "day" },
                }],
                "others": 0,
            })
        );
    }
}
