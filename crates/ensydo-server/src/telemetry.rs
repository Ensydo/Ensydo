//! The clients' telemetry on its way to the collector (routes/client.ts' `/telemetry/v1/:signal`
//! and telemetry.ts' `forward`). Any account can turn telemetry on, so only the web app's own data
//! gets through: its service, tagged with the user who sent it, its URLs and paths without IDs.
//! The collector's token stays on the server.

use std::fmt::Write as _;

use ensydo_kernel::redact::{URL_ATTRIBUTES, telemetry_path};
use http::{HeaderName, HeaderValue, Request, header};
use serde_json::{Map, Value, json};
use tokio::time::{Duration, Instant};

use crate::config::TelemetryConfig;
use crate::http::lenient_json;
use crate::outbound::{Body, Client};

/// The web app's service name; the server's own (`ensydo`) can't be claimed by a client.
pub const CLIENT_SERVICE: &str = "ensydo-web";

/// How long the collector may take: `AbortSignal.timeout(10_000)`.
const FORWARD_TIMEOUT: Duration = Duration::from_secs(10);

/// What the web app sends: traces and metrics, no logs (`CLIENT_SIGNALS`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Signal {
    /// `resourceSpans`
    Traces,
    /// `resourceMetrics`
    Metrics,
}

impl Signal {
    /// The signal a path names; `None` for any other (logs included).
    #[must_use]
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "traces" => Some(Self::Traces),
            "metrics" => Some(Self::Metrics),
            _ => None,
        }
    }

    /// The request's one key: `RESOURCES`.
    const fn resources(self) -> &'static str {
        match self {
            Self::Traces => "resourceSpans",
            Self::Metrics => "resourceMetrics",
        }
    }
}

/// `typeof a === 'object' && a.key` as a string: the attribute's key.
fn key_of(attribute: &Value) -> Option<&str> {
    attribute.get("key")?.as_str()
}

/// `a?.value?.stringValue` when it's a string.
fn string_value(attribute: &Value) -> Option<&str> {
    attribute.get("value")?.get("stringValue")?.as_str()
}

/// A resource's attributes kept: the ones a client may set (`clientOtlp`'s filter).
fn kept(attribute: &Value) -> bool {
    key_of(attribute).is_some_and(|key| {
        key != "user.id"
            && (!key.starts_with("service.") || key == "service.name" || key == "service.version")
    })
}

/// Every URL and path attribute cut by `telemetry_path` (`scrubPaths`): older builds still send
/// list and task codes in `url.path`. Iterative, as the body nests as deep as the client likes.
fn scrub_paths(body: &mut Value) {
    let mut stack = vec![body];
    while let Some(node) = stack.pop() {
        match node {
            Value::Object(map) => {
                let url = map
                    .get("key")
                    .and_then(Value::as_str)
                    .is_some_and(|key| URL_ATTRIBUTES.contains(&key));
                if url
                    && let Some(Value::String(path)) =
                        map.get_mut("value").and_then(|v| v.get_mut("stringValue"))
                {
                    *path = telemetry_path(path);
                } else {
                    stack.extend(map.values_mut());
                }
            }
            Value::Array(items) => stack.extend(items.iter_mut()),
            _ => {}
        }
    }
}

/// A client's OTLP/JSON request, checked and re-encoded (`clientOtlp`): every resource must be
/// the web app's service, loses other `service.*` attributes and any `user.id`, and is tagged
/// with `user_id`; URLs and paths lose their IDs. `None` when it's anything else.
#[must_use]
pub fn client_otlp(signal: Signal, raw: &[u8], user_id: &str) -> Option<String> {
    // `new TextDecoder().decode(raw)`: lossy UTF-8, a byte order mark dropped.
    let text = String::from_utf8_lossy(raw);
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    // A lone surrogate escape (a string cut between UTF-16 units) reads as U+FFFD, as the
    // other JSON bodies do: `JSON.parse` keeps it, serde_json refuses it.
    let mut body: Value = serde_json::from_slice(&lenient_json(text.as_bytes())).ok()?;
    let Value::Object(top) = &mut body else {
        return None;
    };
    let key = signal.resources();
    if top.len() != 1 || !top.contains_key(key) {
        return None;
    }
    let Some(Value::Array(list)) = top.get_mut(key) else {
        return None;
    };
    for item in list.iter_mut() {
        let Some(Value::Array(attributes)) = item
            .as_object_mut()
            .and_then(|item| item.get_mut("resource"))
            .and_then(Value::as_object_mut)
            .and_then(|resource| resource.get_mut("attributes"))
        else {
            return None;
        };
        // Exactly one: which of two a collector takes is its own choice.
        let mut services = attributes
            .iter()
            .filter(|a| key_of(a) == Some("service.name"))
            .map(string_value);
        if services.next() != Some(Some(CLIENT_SERVICE)) || services.next().is_some() {
            return None;
        }
        attributes.retain(kept);
        attributes.push(json!({ "key": "user.id", "value": { "stringValue": user_id } }));
    }
    scrub_paths(&mut body);
    Some(js_stringify(&body))
}

/// `JSON.stringify` of a parsed body: as serde_json writes it, but numbers as JS does (all of
/// them doubles: `1e21`, `1.5e-7`, `100` for `1e2`).
fn js_stringify(value: &Value) -> String {
    let mut out = String::new();
    write_js(value, &mut out);
    out
}

fn write_js(value: &Value, out: &mut String) {
    match value {
        Value::Number(n) => {
            let n = n.as_f64().unwrap_or(f64::NAN);
            if n == 0.0 {
                // -0 too.
                out.push('0');
            } else if n.is_finite() {
                out.push_str(ryu_js::Buffer::new().format_finite(n));
            } else {
                out.push_str("null");
            }
        }
        Value::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_js(item, out);
            }
            out.push(']');
        }
        Value::Object(map) => write_object(map, out),
        // Strings, booleans and null as serde_json writes them (JSON.stringify's escapes).
        other => {
            let _ = write!(out, "{other}");
        }
    }
}

/// A key JavaScript treats as an array index (`"0"` to `"4294967294"`, no leading zero): its
/// objects list those first, in ascending order, then the rest as they came.
fn array_index(key: &str) -> Option<u32> {
    if key.len() > 1 && key.starts_with('0') {
        return None;
    }
    if !key.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    key.parse::<u32>().ok().filter(|&n| n != u32::MAX)
}

fn write_object(map: &Map<String, Value>, out: &mut String) {
    let mut indices: Vec<(u32, &String, &Value)> = map
        .iter()
        .filter_map(|(key, item)| Some((array_index(key)?, key, item)))
        .collect();
    indices.sort_unstable_by_key(|&(n, ..)| n);
    let rest = map.iter().filter(|(key, _)| array_index(key).is_none());
    out.push('{');
    let entries = indices
        .into_iter()
        .map(|(_, key, item)| (key, item))
        .chain(rest);
    for (i, (key, item)) in entries.enumerate() {
        if i > 0 {
            out.push(',');
        }
        let _ = write!(out, "{}:", Value::String(key.clone()));
        write_js(item, out);
    }
    out.push('}');
}

/// Sends a client's request on to the signal's endpoint (`forward`): its status, 204 when the
/// signal has no endpoint (dropped, as the server's own).
///
/// # Errors
/// It couldn't be sent (a header no request takes, the collector unreachable or too slow).
pub async fn forward(
    client: &Client,
    config: &TelemetryConfig,
    signal: Signal,
    body: String,
) -> Result<u16, String> {
    let url = match signal {
        Signal::Traces => &config.endpoints.traces,
        Signal::Metrics => &config.endpoints.metrics,
    };
    let Some(url) = url else {
        return Ok(204);
    };
    let mut req = Request::post(url.as_str());
    for (name, value) in &config.headers {
        // `{ ...headers, 'content-type': 'application/json' }`: ours replaces a configured one.
        if name.eq_ignore_ascii_case("content-type") {
            continue;
        }
        let name = HeaderName::from_bytes(name.as_bytes()).map_err(|err| err.to_string())?;
        let value = HeaderValue::from_str(value).map_err(|err| err.to_string())?;
        req = req.header(name, value);
    }
    let req = req
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body))
        .map_err(|err| err.to_string())?;
    let res = client
        .send(req, Instant::now() + FORWARD_TIMEOUT)
        .await
        .map_err(|err| err.to_string())?;
    // The answer's body isn't read (`res.body?.cancel()`).
    Ok(res.status().as_u16())
}

#[cfg(test)]
mod tests {
    use super::*;

    const USER: &str = "6f1c1a52-6a4e-4c8e-9a43-0d9c2b1f7e10";

    fn otlp(signal: Signal, body: &Value) -> Option<Value> {
        let out = client_otlp(signal, body.to_string().as_bytes(), USER)?;
        Some(serde_json::from_str(&out).unwrap())
    }

    fn resource(attributes: &Value) -> Value {
        json!({ "resource": { "attributes": attributes }, "scopeSpans": [] })
    }

    #[test]
    fn only_the_web_app_s_service_gets_through_tagged_with_its_user() {
        let body = json!({ "resourceSpans": [resource(&json!([
            { "key": "service.name", "value": { "stringValue": "ensydo-web" } },
            { "key": "service.version", "value": { "stringValue": "1.2.3" } },
            { "key": "service.namespace", "value": { "stringValue": "x" } },
            { "key": "service.instance.id", "value": { "stringValue": "y" } },
            { "key": "user.id", "value": { "stringValue": "someone-else" } },
            { "key": "browser.language", "value": { "stringValue": "de" } },
            null, 5, "x", { "key": 7 },
        ]))] });
        assert_eq!(
            otlp(Signal::Traces, &body).unwrap()["resourceSpans"][0]["resource"]["attributes"],
            json!([
                { "key": "service.name", "value": { "stringValue": "ensydo-web" } },
                { "key": "service.version", "value": { "stringValue": "1.2.3" } },
                { "key": "browser.language", "value": { "stringValue": "de" } },
                { "key": "user.id", "value": { "stringValue": USER } },
            ])
        );
        let server = json!({ "resourceSpans": [resource(&json!([
            { "key": "service.name", "value": { "stringValue": "ensydo" } },
        ]))] });
        assert_eq!(otlp(Signal::Traces, &server), None);
    }

    #[test]
    fn anything_but_one_signal_s_resources_is_refused() {
        let ok = resource(&json!([
            { "key": "service.name", "value": { "stringValue": "ensydo-web" } },
        ]));
        assert!(otlp(Signal::Metrics, &json!({ "resourceMetrics": [ok.clone()] })).is_some());
        assert!(otlp(Signal::Metrics, &json!({ "resourceMetrics": [] })).is_some());
        for bad in [
            json!({ "resourceSpans": [ok.clone()] }),
            json!({ "resourceMetrics": [ok.clone()], "more": 1 }),
            json!({ "resourceMetrics": {} }),
            json!({ "resourceMetrics": [null] }),
            json!({ "resourceMetrics": [[]] }),
            json!({ "resourceMetrics": [{ "resource": "x" }] }),
            json!({ "resourceMetrics": [{ "resource": { "attributes": {} } }] }),
            json!({ "resourceMetrics": [ok, resource(&json!([]))] }),
            json!([1]),
            json!("x"),
        ] {
            assert_eq!(otlp(Signal::Metrics, &bad), None, "{bad}");
        }
        assert_eq!(client_otlp(Signal::Traces, b"{nope", USER), None);
    }

    #[test]
    fn urls_and_paths_lose_their_ids_anywhere() {
        let body = json!({ "resourceSpans": [{
            "resource": { "attributes": [
                { "key": "service.name", "value": { "stringValue": "ensydo-web" } },
            ] },
            "scopeSpans": [{ "spans": [{ "attributes": [
                { "key": "url.path", "value": { "stringValue": "/l/abc?q=1" } },
                { "key": "other", "value": { "stringValue": "/l/abc" } },
            ] }] }],
        }] });
        let out = otlp(Signal::Traces, &body).unwrap();
        let attributes = &out["resourceSpans"][0]["scopeSpans"][0]["spans"][0]["attributes"];
        assert_eq!(attributes[0]["value"]["stringValue"], "/l/:id");
        assert_eq!(attributes[1]["value"]["stringValue"], "/l/abc");
    }

    #[test]
    fn index_keys_come_first_and_lone_surrogates_read_as_replacement() {
        let raw = r#"{"resourceMetrics":[{"resource":{"attributes":[{"key":"service.name","value":{"stringValue":"ensydo-web"}}]},"o":{"b":1,"1":2,"0":3,"4294967295":4,"01":5,"4294967294":6},"s":"\ud800x\udc00"}]}"#;
        let out = client_otlp(Signal::Metrics, raw.as_bytes(), USER).unwrap();
        // `JSON.stringify(JSON.parse(raw))` in Node orders the keys so; it keeps the surrogates.
        assert!(
            out.contains(r#""o":{"0":3,"1":2,"4294967294":6,"b":1,"4294967295":4,"01":5}"#),
            "{out}"
        );
        assert!(out.contains("\"s\":\"\u{fffd}x\u{fffd}\""), "{out}");
    }

    #[test]
    fn written_as_json_stringify_writes_it() {
        let raw = "\u{feff}{\"resourceMetrics\":[{\"resource\":{\"attributes\":[{\"key\":\"service.name\",\"value\":{\"stringValue\":\"ensydo-web\"}}]},\"n\":[1700000000000000000,1e2,1.5e-7,-0,1e21,0.1,\"\\u001f\\u2028é\"]}]}";
        let out = client_otlp(Signal::Metrics, raw.as_bytes(), USER).unwrap();
        // `JSON.stringify(JSON.parse(raw))` in Node, the user's attribute added.
        assert_eq!(
            out,
            format!(
                "{{\"resourceMetrics\":[{{\"resource\":{{\"attributes\":[{{\"key\":\"service.name\",\"value\":{{\"stringValue\":\"ensydo-web\"}}}},{{\"key\":\"user.id\",\"value\":{{\"stringValue\":\"{USER}\"}}}}]}},\"n\":[1700000000000000000,100,1.5e-7,0,1e+21,0.1,\"\\u001f\u{2028}é\"]}}]}}"
            )
        );
    }

    #[test]
    fn a_second_service_name_is_refused() {
        let body = json!({ "resourceSpans": [resource(&json!([
            { "key": "service.name", "value": { "stringValue": "ensydo-web" } },
            { "key": "service.name", "value": { "stringValue": "ensydo" } },
        ]))] });
        assert_eq!(otlp(Signal::Traces, &body), None);
    }
}
