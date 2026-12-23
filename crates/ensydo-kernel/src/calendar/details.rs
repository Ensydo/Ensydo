//! What's the same for every occurrence of an event (`calendar.ts` `extrasOf`): the people,
//! the video call link, the spot, the attachments and the event's own alarms.

use serde::Serialize;

use super::ics::{Component, Property, Value, is_js_space};

/// `EventPerson`: a name (CN) if given, and an address (lower case, '' if none)
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct EventPerson {
    /// CN, without its quotes
    pub name: Option<String>,
    /// The address, lower case, without `mailto:`
    pub email: String,
}

/// `EventAttendee`: a guest and their answer
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct EventAttendee {
    /// CN
    pub name: Option<String>,
    /// The address
    pub email: String,
    /// PARTSTAT: `yes`, `no`, `maybe` or `pending`
    pub status: &'static str,
    /// Whether this guest is the organizer
    pub organizer: bool,
}

/// `{ lat, lon }`
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Geo {
    /// Latitude
    pub lat: f64,
    /// Longitude
    pub lon: f64,
}

/// An ATTACH link: `{ url, name }`
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Attachment {
    /// The http(s) link
    pub url: String,
    /// Its file name, label, last path segment or host
    pub name: String,
}

/// `MAX_ATTENDEES`: guests kept per event, at most
pub const MAX_ATTENDEES: usize = 100;

/// The alarms kept of an event, at most (calendars let you set five or so): each of its
/// occurrences reminds at every one.
const MAX_ALARMS: usize = 100;

/// `String.prototype.trim`
fn trim(s: &str) -> &str {
    s.trim_matches(is_js_space)
}

/// `param(p, name)`: the parameter, trimmed, None when empty
pub(super) fn param(p: &Property, name: &str) -> Option<String> {
    let v = trim(p.param(name)?);
    (!v.is_empty()).then(|| v.to_owned())
}

/// `String(p.getFirstValue() ?? '')` for a string-typed value
fn first_string(p: &Property) -> String {
    p.first_str().unwrap_or_default().to_owned()
}

/// `s.replace(/^mailto:/i, '')`
fn strip_mailto(s: &str) -> &str {
    match s.get(..7) {
        Some(head) if head.eq_ignore_ascii_case("mailto:") => s.get(7..).unwrap_or(""),
        _ => s,
    }
}

/// `address(p)`: a CAL-ADDRESS as a plain address
fn address(p: &Property) -> String {
    trim(strip_mailto(&first_string(p))).to_lowercase()
}

/// `s.replace(/^"|"$/g, '')`
fn unquote(s: &str) -> String {
    let s = s.strip_prefix('"').unwrap_or(s);
    s.strip_suffix('"').unwrap_or(s).to_owned()
}

fn person(p: &Property) -> EventPerson {
    EventPerson {
        name: param(p, "cn").map(|n| unquote(&n)),
        email: address(p),
    }
}

/// `organizerOf`
pub(super) fn organizer(c: &Component) -> Option<EventPerson> {
    let who = person(c.prop("organizer")?);
    let named = who.name.as_deref().is_some_and(|n| !n.is_empty());
    (!who.email.is_empty() || named).then_some(who)
}

/// `declinedBy`: the lower-case addresses of the attendees with PARTSTAT=DECLINED
pub(super) fn declined_by(c: &Component) -> Vec<String> {
    c.props_named("attendee")
        .filter(|p| p.param("partstat").unwrap_or("").to_uppercase() == "DECLINED")
        .map(address)
        .filter(|a| !a.is_empty())
        .collect()
}

/// `attendeesOf`: the guests with their answers (not rooms or resources), at most 100
pub(super) fn attendees(c: &Component, organizer: Option<&EventPerson>) -> Vec<EventAttendee> {
    let mut out = Vec::new();
    for p in c.props_named("attendee") {
        if out.len() >= MAX_ATTENDEES {
            break;
        }
        let who = person(p);
        if who.email.is_empty() && who.name.as_deref().is_none_or(str::is_empty) {
            continue;
        }
        let kind = param(p, "cutype").map(|k| k.to_uppercase());
        if matches!(kind.as_deref(), Some("ROOM" | "RESOURCE")) {
            continue;
        }
        let status = match param(p, "partstat").map(|s| s.to_uppercase()).as_deref() {
            Some("ACCEPTED") => "yes",
            Some("DECLINED") => "no",
            Some("TENTATIVE") => "maybe",
            _ => "pending",
        };
        let organizer = organizer.is_some_and(|o| !o.email.is_empty() && o.email == who.email);
        out.push(EventAttendee {
            name: who.name,
            email: who.email,
            status,
            organizer,
        });
    }
    out
}

fn geo_ok(lat: f64, lon: f64) -> Option<Geo> {
    (lat.is_finite() && lon.is_finite() && lat.abs() <= 90.0 && lon.abs() <= 180.0)
        .then_some(Geo { lat, lon })
}

/// `Number(s)` for a run of digits and dots (`-?[\d.]+`)
fn number(s: &str) -> f64 {
    s.parse().unwrap_or(f64::NAN)
}

/// `geoOf`: GEO, else Apple's structured location
pub(super) fn geo(c: &Component) -> Option<Geo> {
    if let Some(p) = c.prop("geo")
        && p.is_multi()
        && let Ok(values) = p.all()
    {
        let n = |v: Option<&Value>| match v {
            Some(Value::Float(f)) => *f,
            Some(Value::Str(s)) => number(trim(s)),
            _ => f64::NAN,
        };
        if let Some(g) = geo_ok(n(values.first()), n(values.get(1))) {
            return Some(g);
        }
    }
    // /^geo:(-?[\d.]+),(-?[\d.]+)/i
    let apple = c.text("x-apple-structured-location")?;
    let rest = match apple.get(..4) {
        Some(h) if h.eq_ignore_ascii_case("geo:") => apple.get(4..)?,
        _ => return None,
    };
    let coord = |s: &str| -> Option<(String, usize)> {
        let neg = s.starts_with('-');
        let body = s.get(usize::from(neg)..)?;
        let len = body
            .find(|c: char| !c.is_ascii_digit() && c != '.')
            .unwrap_or(body.len());
        (len > 0).then(|| {
            (
                s.get(..len + usize::from(neg)).unwrap_or("").to_owned(),
                len + usize::from(neg),
            )
        })
    };
    let (lat, used) = coord(rest)?;
    let rest = rest.get(used..)?.strip_prefix(',')?;
    let (lon, _) = coord(rest)?;
    geo_ok(number(&lat), number(&lon))
}

/// `isWeb`: `/^https?:\/\/[^\s]+$/i`
pub(super) fn is_web(s: &str) -> bool {
    scheme_len(s).is_some_and(|n| s.len() > n && !s.chars().any(is_js_space))
}

/// The length of a leading `http://` or `https://`, any case
fn scheme_len(s: &str) -> Option<usize> {
    let lower = s.get(..8.min(s.len()))?.to_ascii_lowercase();
    if lower.starts_with("https://") {
        Some(8)
    } else if lower.starts_with("http://") {
        Some(7)
    } else {
        None
    }
}

/// `decodeURIComponent`; None where it throws (a broken escape or invalid UTF-8)
fn decode_uri_component(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while let Some(&c) = b.get(i) {
        if c == b'%' {
            let hex = s.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(c);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// `attachmentsOf`: ATTACH links (http(s) only), named, at most 20
pub(super) fn attachments(c: &Component) -> Vec<Attachment> {
    let mut out: Vec<Attachment> = Vec::new();
    for p in c.props_named("attach") {
        let url = trim(&first_string(p)).to_owned();
        if !is_web(&url) || out.iter().any(|a| a.url == url) {
            continue;
        }
        let name = param(p, "filename")
            .or_else(|| param(p, "x-filename"))
            .or_else(|| param(p, "label"))
            .unwrap_or_else(|| {
                // The link's last path segment, else its host
                let after = url.get(scheme_len(&url).unwrap_or(0)..).unwrap_or("");
                let host_end = after.find(['/', '?', '#']).unwrap_or(after.len());
                let host = after.get(..host_end).unwrap_or("");
                let rest = after.get(host_end..).unwrap_or("");
                let path = rest
                    .get(..rest.find(['?', '#']).unwrap_or(rest.len()))
                    .unwrap_or("");
                let last = path.split('/').rfind(|s| !s.is_empty());
                match last {
                    // No host: the pattern doesn't match, so the link itself
                    _ if host.is_empty() => url.clone(),
                    Some(l) => decode_uri_component(l).unwrap_or_else(|| l.to_owned()),
                    None => host.to_owned(),
                }
            });
        out.push(Attachment { url, name });
        if out.len() >= 20 {
            break;
        }
    }
    out
}

/// `Math.round`: halves up
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// `alarmsOf`: the DISPLAY and AUDIO alarms as minutes from the start, sorted, no repeats.
/// `start_ms` is the event's start, `span_ms` its length; Err where reading a TRIGGER throws
pub(super) fn alarms(
    c: &Component,
    start_ms: f64,
    span_ms: f64,
) -> Result<Vec<i64>, super::ics::ParseError> {
    let mut out = std::collections::BTreeSet::new();
    for a in c.comps_named("valarm") {
        if out.len() == MAX_ALARMS {
            break;
        }
        let action = match a.prop("action").map(Property::first).transpose()?.flatten() {
            Some(Value::Str(s)) => s.to_uppercase(),
            None => "DISPLAY".to_owned(),
            Some(_) => a
                .prop("action")
                .and_then(Property::first_str)
                .unwrap_or("")
                .to_uppercase(),
        };
        if action != "DISPLAY" && action != "AUDIO" {
            continue;
        }
        let Some(trigger) = a.prop("trigger") else {
            continue;
        };
        let minutes = match trigger.first()? {
            Some(Value::Duration(secs)) => {
                let from_end = param(trigger, "related").is_some_and(|r| r.to_uppercase() == "END");
                #[expect(clippy::cast_precision_loss, reason = "durations are far below 2^53")]
                let m = secs as f64 / 60.0;
                m + if from_end { span_ms / 60_000.0 } else { 0.0 }
            }
            Some(Value::Time(t)) => {
                // `toUnixTime()`: the fields as UTC (a floating time has no offset)
                #[expect(clippy::cast_precision_loss, reason = "time fields are small")]
                let at = crate::quickadd::JsDate::utc(
                    t.year as f64,
                    (t.month - 1) as f64,
                    t.day as f64,
                    t.hour as f64,
                    t.minute as f64,
                    t.second as f64,
                    0.0,
                );
                (at - start_ms) / 60_000.0
            }
            _ => continue,
        };
        // Within four weeks either way: anything else is a broken file
        if minutes.is_finite() && minutes.abs() <= 40_320.0 {
            #[expect(clippy::cast_possible_truncation, reason = "within ±40,320")]
            out.insert(js_round(minutes) as i64);
        }
    }
    Ok(out.into_iter().collect())
}

/// `textProp`: the first value as a string, None when missing or empty
fn texts(c: &Component, names: &[&str]) -> Vec<Option<String>> {
    names.iter().map(|n| c.text(n)).collect()
}

/// The hosts of video calls (`JOIN_HOSTS`): exact names, and names with their subdomains
fn join_host(host: &str) -> bool {
    let exact = [
        "teams.microsoft.com",
        "teams.live.com",
        "meet.proton.me",
        "meet.jit.si",
        "8x8.vc",
        "meet.goto.com",
    ];
    let with_subdomains = [
        "meet.google.com",
        "zoom.us",
        "zoom.com",
        "zoomgov.com",
        "webex.com",
        "whereby.com",
        "gotomeeting.com",
    ];
    exact.contains(&host)
        || with_subdomains
            .iter()
            .any(|d| host == *d || host.strip_suffix(d).is_some_and(|head| head.ends_with('.')))
}

/// `conferenceUrl`: RFC 7986 CONFERENCE, its first web link, a video one first
fn conference_url(c: &Component) -> Option<String> {
    let links: Vec<(String, Option<String>)> = c
        .props_named("conference")
        .map(|p| (trim(&first_string(p)).to_owned(), param(p, "feature")))
        .filter(|(url, _)| is_web(url))
        .collect();
    let video = links.iter().find(|(_, f)| {
        f.as_deref()
            .is_some_and(|f| f.to_lowercase().contains("video"))
    });
    video.or(links.first()).map(|(url, _)| url.clone())
}

/// `[^\s<>"'\\]`
fn url_char(c: char) -> bool {
    !is_js_space(c) && !matches!(c, '<' | '>' | '"' | '\'' | '\\')
}

/// The host of a link: `/^https?:\/\/(?:[^/?#@]*@)?([^/?#:]+)/i`, lower case
fn host_of(url: &str) -> Option<String> {
    let after = url.get(scheme_len(url)?..)?;
    let host = |s: &str| -> Option<String> {
        let end = s.find(['/', '?', '#', ':']).unwrap_or(s.len());
        let h = s.get(..end)?;
        (!h.is_empty()).then(|| h.to_lowercase())
    };
    let user_end = after.find(['/', '?', '#', '@']);
    if let Some(i) = user_end
        && after.get(i..=i) == Some("@")
        && let Some(h) = host(after.get(i + 1..)?)
    {
        return Some(h);
    }
    host(after)
}

/// `findJoinUrl`: the first link to a video call host in the texts, in order
fn find_join_url(texts: &[Option<String>]) -> Option<String> {
    for text in texts.iter().flatten() {
        let mut from = 0;
        while let Some(rest) = text.get(from..) {
            // The next `http://` or `https://`, any case
            let http = |w: &[u8]| w.eq_ignore_ascii_case(b"http");
            let Some(at) = rest.as_bytes().windows(4).position(http) else {
                break;
            };
            let candidate = rest.get(at..).unwrap_or("");
            let Some(scheme) = scheme_len(candidate) else {
                from += at + 4;
                continue;
            };
            let body = candidate.get(scheme..).unwrap_or("");
            let len = body.find(|c: char| !url_char(c)).unwrap_or(body.len());
            if len == 0 {
                from += at + 4;
                continue;
            }
            let matched = candidate.get(..scheme + len).unwrap_or("");
            from += at + scheme + len;
            let url = matched.trim_end_matches([')', '.', ',', ';', ':', '!']);
            if host_of(url).is_some_and(|h| join_host(&h)) {
                return Some(url.to_owned());
            }
        }
    }
    None
}

/// The join link: CONFERENCE first, then a known host in the other fields
pub(super) fn join_url(c: &Component) -> Option<String> {
    conference_url(c).or_else(|| {
        find_join_url(&texts(
            c,
            &[
                "x-google-conference",
                "x-microsoft-skypeteamsmeetingurl",
                "url",
                "location",
                "description",
            ],
        ))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_join_hosts_with_and_without_subdomains() {
        assert!(join_host("us02web.zoom.us"));
        assert!(join_host("meet.google.com"));
        assert!(!join_host("notzoom.us"));
        assert!(!join_host("teams.microsoft.com.evil.example"));
        assert!(!join_host("x.teams.live.com"));
    }

    #[test]
    fn finds_the_first_join_link_and_trims_punctuation() {
        let t = [Some(
            "See https://example.com/a and (https://us02web.zoom.us/j/123?pwd=x).".to_owned(),
        )];
        assert_eq!(
            find_join_url(&t).as_deref(),
            Some("https://us02web.zoom.us/j/123?pwd=x")
        );
        let t = [Some("HTTPS://user@Meet.Google.com/abc-def".to_owned())];
        assert_eq!(
            find_join_url(&t).as_deref(),
            Some("HTTPS://user@Meet.Google.com/abc-def")
        );
    }

    #[test]
    fn decodes_uri_components_as_js() {
        assert_eq!(decode_uri_component("a%20b").as_deref(), Some("a b"));
        assert_eq!(decode_uri_component("%E2%82%AC").as_deref(), Some("€"));
        assert_eq!(decode_uri_component("%zz"), None);
        assert_eq!(decode_uri_component("%C3"), None);
    }

    #[test]
    fn rounds_halves_up_as_math_round() {
        assert!((js_round(-2.5) - -2.0).abs() < f64::EPSILON);
        assert!((js_round(2.5) - 3.0).abs() < f64::EPSILON);
    }
}
