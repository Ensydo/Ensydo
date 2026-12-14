//! `redact.ts`: takes what could identify someone or hold their content out of diagnostic text
//! (error messages, stacks, console output) and telemetry paths. Tests:
//! `packages/core/src/redact.test.ts` (on the shim) and the unit tests below.
//!
//! The patterns are the TS's, written as in TS and run as JS runs them (`quickadd::jsre`).
//! Counts are in UTF-16 code units, as JS counts them (`long_quoted`).

use crate::quickadd::jsre::{Match, Re, next_char, re};
use crate::quickadd::text::u16_len;

/// A UUID: a record's, a list's (its space's), a user's, a file's ID (`UUID`)
const UUID: &str = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/// What an ID in a path becomes for telemetry (`PATH_ID`): routes still group.
pub const PATH_ID: &str = ":id";

/// Span and metric attributes that hold a URL or a path (`URL_ATTRIBUTES`)
pub const URL_ATTRIBUTES: [&str; 5] = [
    "url.full",
    "url.path",
    "http.url",
    "http.target",
    "http.route",
];

/// `$1` then `rest`: a replacement that keeps the first group.
fn group1(text: &str, m: &Match, rest: &str) -> String {
    format!("{}{rest}", m.get(text, 1).unwrap_or(""))
}

fn uuid_re() -> &'static Re {
    re!(format!("\\b{UUID}\\b"), "gi")
}

/// `ID_RULES`: UUIDs, the app's codes in its paths and tag names in its paths.
fn ids(text: &str) -> String {
    let out = uuid_re().replace_all(text, |_| "<id>".to_owned());
    let codes = re!("(\\/[lft]\\/)[0-9A-Za-z]{8,22}(?![\\w-])", "g");
    let out = codes.replace_all(&out, |m| group1(&out, m, "<id>"));
    re!("\\/tag\\/[^\\s/?#'\"`<>)]+", "g").replace_all(&out, |_| "/tag/-".to_owned())
}

/// `redact.ts` `redact`: `text` with URLs cut to their path and emails, IDs, tokens and long
/// quoted values replaced.
#[must_use]
pub fn redact(text: &str) -> String {
    // URLs: origin and path only.
    let urls = re!(
        "\\b((?:https?|wss?|capacitor|com\\.ensydo\\.app):\\/\\/[^\\s?#'\"`<>)]*)[?#][^\\s'\"`<>)]*",
        "gi"
    );
    let out = urls.replace_all(text, |m| group1(text, m, ""));
    let emails = re!("\\b[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+\\b", "g");
    let out = emails.replace_all(&out, |_| "<email>".to_owned());
    let out = ids(&out);
    // Tokens, keys and record IDs: long runs with both letters and digits.
    let tokens = re!("[A-Za-z0-9_\\-+=]{20,}", "g");
    let out = tokens.replace_all(&out, |m| {
        let s = m.text(&out);
        if s.bytes().any(|b| b.is_ascii_digit()) && s.bytes().any(|b| b.is_ascii_alphabetic()) {
            "<token>".to_owned()
        } else {
            s.to_owned()
        }
    });
    // Long quoted strings are likely values (a title, a note).
    long_quoted(&out)
}

/// `/(["'`])[^"'`\n]{24,}\1/g` → `$1…$1`, with the 24 counted in UTF-16 code units. The value
/// can't hold a quote, so a match runs to the next quote; one too short is passed over by a
/// character, as the regex would, so its closing quote can open the next.
fn long_quoted(text: &str) -> String {
    let quoted = re!("([\"'`])([^\"'`\\n]+)\\1");
    let mut out = String::new();
    let mut last = 0;
    let mut pos = 0;
    while let Some(m) = quoted.exec_at(text, pos) {
        if u16_len(m.get(text, 2).unwrap_or("")) < 24 {
            pos = next_char(text, m.start());
            continue;
        }
        let q = m.get(text, 1).unwrap_or("");
        out.push_str(text.get(last..m.start()).unwrap_or(""));
        out.push_str(&format!("{q}…{q}"));
        last = m.end();
        pos = m.end();
    }
    out.push_str(text.get(last..).unwrap_or(""));
    out
}

/// `redact.ts` `redactIds`: `text` with only its IDs replaced (UUIDs, list, filter and task
/// codes and tag names in the app's paths).
#[must_use]
pub fn redact_ids(text: &str) -> String {
    ids(text)
}

/// The segments after these are a code or a read-only link's token (`CODED`).
const CODED: [&str; 6] = ["l", "f", "t", "s", "v", "view"];

fn origin_of(s: &str) -> &str {
    re!("^[a-z][a-z\\d+.-]*:\\/\\/[^/]*", "i")
        .exec(s)
        .map_or("", |m| m.text(s))
}

/// `redact.ts` `telemetryPath`: a path (or URL) with query and fragment cut, tag names as
/// `/tag/-` and every ID as `:id`.
#[must_use]
pub fn telemetry_path(path: &str) -> String {
    let cut = path.split(['?', '#']).next().unwrap_or("");
    let origin = origin_of(cut);
    let rest = cut.get(origin.len()..).unwrap_or("");
    let id_segment = re!("^(?=[\\w-]*[\\dA-Z])[\\w-]{16,}$");
    let given: Vec<&str> = rest.split('/').collect();
    let mut segments: Vec<String> = Vec::with_capacity(given.len());
    for (i, segment) in given.iter().enumerate() {
        // Each segment looks at the one before it as the TS leaves it (already replaced).
        let out = match i.checked_sub(1).and_then(|p| segments.get(p)) {
            None => (*segment).to_owned(),
            Some(before) if before == "tag" => "-".to_owned(),
            Some(before)
                if (CODED.contains(&before.as_str()) && !segment.is_empty())
                    || id_segment.test(segment) =>
            {
                PATH_ID.to_owned()
            }
            Some(_) => re!(UUID, "gi").replace_all(segment, |_| PATH_ID.to_owned()),
        };
        segments.push(out);
    }
    format!("{origin}{}", segments.join("/"))
}

/// `redact.ts` `telemetryUrl`: on one of `own` origins the path as `telemetry_path` leaves it;
/// anywhere else only the origin; `data:` and the like only their scheme.
#[must_use]
pub fn telemetry_url(url: &str, own: &[String]) -> String {
    if let Some(m) = re!("^([a-z][a-z\\d+.-]*:\\/\\/[^/?#]*)(.*)$", "i").exec(url) {
        let origin = m.get(url, 1).unwrap_or("");
        let rest = m.get(url, 2).unwrap_or("");
        return if own.iter().any(|o| o == origin) {
            format!("{origin}{}", telemetry_path(rest))
        } else {
            origin.to_owned()
        };
    }
    match re!("^[a-z][a-z\\d+.-]*:", "i").exec(url) {
        Some(m) => m.text(url).to_owned(),
        None => telemetry_path(url),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cuts_urls_and_replaces_ids() {
        assert_eq!(
            redact("GET https://app.ensydo.com/l/AbCdEfGh?x=secret#k failed"),
            "GET https://app.ensydo.com/l/<id> failed"
        );
        assert_eq!(redact("mail ann@example.com now"), "mail <email> now");
        assert_eq!(
            redact("id 0F1e2d3c-4b5a-4968-8776-655443322110 x"),
            "id <id> x"
        );
        assert_eq!(redact("/tag/Pläne?x"), "/tag/-?x");
        assert_eq!(redact("t abcdefghij0123456789xyz"), "t <token>");
        assert_eq!(
            redact("abcdefghijklmnopqrstuvwxyz"),
            "abcdefghijklmnopqrstuvwxyz"
        );
        assert_eq!(
            redact("title 'a very long title of a task here' x"),
            "title '…' x"
        );
        assert_eq!(
            redact_ids("/t/AbCdEfGh-x and /t/AbCdEfGh/"),
            "/t/AbCdEfGh-x and /t/<id>/"
        );
        assert!(crate::quickadd::jsre::failed().is_empty());
    }

    #[test]
    fn counts_quoted_values_in_utf16_units() {
        // 12 emoji are 24 UTF-16 units: long in JS.
        let emoji = "😀".repeat(12);
        assert_eq!(redact(&format!("x '{emoji}' y")), "x '…' y");
        // A short value is passed over; its closing quote opens the next (as Node gives).
        assert_eq!(
            redact("x 'short' and then a long value here'"),
            "x 'short'…'"
        );
        assert!(crate::quickadd::jsre::failed().is_empty());
    }

    #[test]
    fn telemetry_paths_and_urls() {
        assert_eq!(telemetry_path("/l/abc?q=1"), "/l/:id");
        assert_eq!(telemetry_path("/tag/home/x"), "/tag/-/x");
        assert_eq!(telemetry_path("/settings/sharing"), "/settings/sharing");
        assert_eq!(telemetry_path("/l/"), "/l/");
        assert_eq!(
            telemetry_path("/api/spaces/0f1e2d3c-4b5a-4968-8776-655443322110/members"),
            "/api/spaces/:id/members"
        );
        assert_eq!(
            telemetry_path("/x/a0f1e2d3c-4b5a-4968-8776-6554433221"),
            "/x/:id"
        );
        assert_eq!(telemetry_path("https://a.b/t/Xy"), "https://a.b/t/:id");
        let own = ["https://app.ensydo.com".to_owned()];
        assert_eq!(
            telemetry_url("https://app.ensydo.com/l/abc?x", &own),
            "https://app.ensydo.com/l/:id"
        );
        assert_eq!(
            telemetry_url("https://cal.example/feed/secret", &own),
            "https://cal.example"
        );
        assert_eq!(telemetry_url("data:image/png;base64,xx", &own), "data:");
        assert_eq!(telemetry_url("/today?x", &own), "/today");
        assert!(crate::quickadd::jsre::failed().is_empty());
    }
}
