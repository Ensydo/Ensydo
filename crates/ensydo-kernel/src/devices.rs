//! `devices.ts`: what the server keeps about a device's user agent (uvRTaufb), only what Settings ›
//! Devices shows ("Firefox · Android", "Android app", "CLI", "Chrome extension"). Tests:
//! `packages/core/src/misc.test.ts` (on the shim).

use crate::quickadd::jsre::re;

/// `DEVICE_BROWSERS`
pub const DEVICE_BROWSERS: [&str; 5] = ["Edge", "Firefox", "Chrome", "Safari", "Browser"];
/// `DEVICE_SYSTEMS`
pub const DEVICE_SYSTEMS: [&str; 5] = ["Android", "iOS", "Windows", "macOS", "Linux"];

/// `Device`: the device behind a user agent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Device {
    /// The Android app.
    App,
    /// The CLI.
    Cli,
    /// The browser extension, in this browser.
    Extension {
        /// One of [`DEVICE_BROWSERS`].
        browser: &'static str,
    },
    /// A browser.
    Browser {
        /// One of [`DEVICE_BROWSERS`].
        browser: &'static str,
        /// One of [`DEVICE_SYSTEMS`], if known.
        os: Option<&'static str>,
    },
}

/// The name in `list` that is `name`.
fn named(list: &[&'static str], name: Option<&str>) -> Option<&'static str> {
    let name = name?;
    list.iter().copied().find(|n| *n == name)
}

/// `deviceOf`: the device behind a user agent, a full one from a request or a stored coarse name.
#[must_use]
pub fn device_of(ua: &str) -> Device {
    if ua == "Android app" || ua.contains("; wv)") {
        return Device::App;
    }
    if ua == "CLI" || re!(r"^ensydo-cli\b").test(ua) {
        return Device::Cli;
    }
    let extension = re!(format!("^({}) extension$", DEVICE_BROWSERS.join("|")));
    if let Some(m) = extension.exec(ua)
        && let Some(browser) = named(&DEVICE_BROWSERS, m.get(ua, 1))
    {
        return Device::Extension { browser };
    }
    let coarse = re!(format!(
        "^({})(?: · ({}))?$",
        DEVICE_BROWSERS.join("|"),
        DEVICE_SYSTEMS.join("|")
    ));
    if let Some(m) = coarse.exec(ua)
        && let Some(browser) = named(&DEVICE_BROWSERS, m.get(ua, 1))
    {
        return Device::Browser {
            browser,
            os: named(&DEVICE_SYSTEMS, m.get(ua, 2)),
        };
    }
    let browser = if ua.contains("Edg/") {
        "Edge"
    } else if ua.contains("Firefox/") {
        "Firefox"
    } else if ua.contains("Chrome/") {
        "Chrome"
    } else if ua.contains("Safari/") {
        "Safari"
    } else {
        "Browser"
    };
    let os = if ua.contains("Android") {
        Some("Android")
    } else if ua.contains("iPhone") || ua.contains("iPad") {
        Some("iOS")
    } else if ua.contains("Windows") {
        Some("Windows")
    } else if ua.contains("Mac OS X") {
        Some("macOS")
    } else if ua.contains("Linux") {
        Some("Linux")
    } else {
        None
    };
    Device::Browser { browser, os }
}

/// `coarseUserAgent`: the coarse name the server stores for a user agent. `extension`: the browser
/// extension (its requests carry the browser's own user agent), "Chrome extension".
#[must_use]
pub fn coarse_user_agent(ua: Option<&str>, extension: bool) -> Option<String> {
    let ua = ua.filter(|u| !u.is_empty())?;
    Some(match device_of(ua) {
        Device::App => "Android app".to_owned(),
        Device::Cli => "CLI".to_owned(),
        Device::Extension { browser } => format!("{browser} extension"),
        Device::Browser { browser, .. } if extension => format!("{browser} extension"),
        Device::Browser {
            browser,
            os: Some(os),
        } => format!("{browser} · {os}"),
        Device::Browser { browser, os: None } => browser.to_owned(),
    })
}

/// `mobileDevice`: a phone or tablet (for the device list's icon).
#[must_use]
pub fn mobile_device(d: &Device) -> bool {
    match d {
        Device::App => true,
        Device::Browser { os, .. } => matches!(*os, Some("Android" | "iOS")),
        Device::Cli | Device::Extension { .. } => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_devices_coarsely() {
        let firefox = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";
        assert_eq!(
            coarse_user_agent(Some(firefox), false).as_deref(),
            Some("Firefox · Linux")
        );
        assert_eq!(
            coarse_user_agent(Some(firefox), true).as_deref(),
            Some("Firefox extension")
        );
        assert_eq!(coarse_user_agent(None, false), None);
        assert_eq!(coarse_user_agent(Some(""), false), None);
        assert_eq!(
            coarse_user_agent(Some("ensydo-cli/1.2 (host)"), false).as_deref(),
            Some("CLI")
        );
        // `\b`: a longer word isn't the CLI.
        assert_eq!(
            coarse_user_agent(Some("ensydo-clix"), false).as_deref(),
            Some("Browser")
        );
        // Stored coarse names read back as themselves.
        for name in [
            "Safari · iOS",
            "Chrome extension",
            "Edge",
            "Android app",
            "CLI",
        ] {
            assert_eq!(coarse_user_agent(Some(name), false).as_deref(), Some(name));
        }
        assert!(mobile_device(&device_of("Safari · iOS")));
        assert!(!mobile_device(&device_of("Chrome · Windows")));
    }
}
