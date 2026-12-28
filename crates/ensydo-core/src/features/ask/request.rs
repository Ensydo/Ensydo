//! The requests in the two APIs' shapes and their answers read back, as the web's
//! `lib/ai/client.ts`: Anthropic's Messages API, and OpenAI's chat completions, which every other
//! provider speaks. An answer is JSON in a schema (structured output).

use ensydo_kernel::sync::transport::Method;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::place::{Place, Provider};
use crate::boundary::Bytes;
use crate::features::account::Sensitive;

/// The Messages API version the requests are written for.
const ANTHROPIC_VERSION: &str = "2026-10-21";
/// Room for the answer (`MAX_TOKENS`).
const MAX_TOKENS: u32 = 8192;
/// The most of a server's own words kept of an error.
const MESSAGE_CHARS: usize = 200;

/// A request on its way to the model, for the shell to send ([`crate::Effect::Model`]).
///
/// The shell sends it as it stands and nothing with it: straight to `url` (no Ensydo server in
/// between), no cookie, no session, no header of the app's own but a generic `User-Agent`. It
/// follows no redirect: the consent and the key are for the address shown, so a 3xx is answered as
/// it came. Plain `http` goes only to this device or its own network, by the address it connects
/// to (checked after the name is looked up); anything else is answered [`crate::Answer::Failed`].
/// It answers at most 4 MB of body, and logs neither the headers nor the bodies.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ModelOp {
    /// Sends it. Answer: [`crate::Answer::Response`], whatever the status, or
    /// [`crate::Answer::Failed`] without one.
    Send {
        /// Its number, for [`ModelOp::Cancel`]: never used twice by one core.
        request: u64,
        /// GET or POST.
        method: Method,
        /// The whole address.
        url: String,
        /// The headers, `[name, value]`; one of them may be the key.
        headers: Vec<(String, Sensitive)>,
        /// The body (none with GET).
        body: Bytes,
    },
    /// Breaks request `request` off if it's still on its way: a notification. Its `Send` is
    /// answered all the same ([`crate::Answer::Failed`]).
    Cancel {
        /// Its number.
        request: u64,
    },
}

/// What's asked, without the model and the key: what "What was sent" shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Prompt {
    /// The instructions.
    pub system: Sensitive,
    /// The questions before this one and their answers, the first first.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub earlier: Vec<Exchange>,
    /// What's wanted.
    pub user: Sensitive,
}

/// A question of the conversation so far, with its answer's text (`AskExchange`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Exchange {
    /// The question.
    pub question: Sensitive,
    /// What the model said.
    pub answer: Sensitive,
}

/// Why no answer came of a request (`AiErrorKind`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FailureKind {
    /// No answer: offline, or the server isn't running.
    Unreachable,
    /// 401 or 403: the key is wrong or missing.
    Key,
    /// 404: the server doesn't know the model.
    Model,
    /// 429.
    Rate,
    /// An answer, but not the one asked for: declined, cut off, another form, or nothing in it.
    Answer,
    /// Any other status.
    Server,
}

/// A request that failed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Failure {
    /// Why.
    pub kind: FailureKind,
    /// The server's own words, when it had any (never in `Debug`: they may quote the request).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<Sensitive>,
}

impl Failure {
    pub(super) fn new(kind: FailureKind) -> Self {
        Self {
            kind,
            message: None,
        }
    }

    fn said(kind: FailureKind, message: Option<&str>) -> Self {
        let message = message.map(str::trim).filter(|m| !m.is_empty());
        Self {
            kind,
            message: message.map(|m| {
                let cut: String = m.chars().take(MESSAGE_CHARS).collect();
                Sensitive::from(cut)
            }),
        }
    }
}

/// Whether `key` can stand in a header: visible ASCII, nothing that would end the line.
pub(super) fn sendable(key: &str) -> bool {
    !key.is_empty() && key.bytes().all(|b| b.is_ascii_graphic())
}

fn headers(place: &Place, key: Option<&Sensitive>) -> Vec<(String, Sensitive)> {
    let mut out = vec![("content-type".to_owned(), "application/json".into())];
    if place.provider == Provider::Anthropic {
        out.push(("anthropic-version".to_owned(), ANTHROPIC_VERSION.into()));
        if let Some(key) = key {
            out.push(("x-api-key".to_owned(), key.clone()));
        }
    } else if let Some(key) = key {
        let value = format!("Bearer {}", key.expose());
        out.push(("authorization".to_owned(), value.into()));
    }
    out
}

/// The request for the models `place` has.
pub(super) fn models(request: u64, place: &Place, key: Option<&Sensitive>) -> ModelOp {
    let path = if place.provider == Provider::Anthropic {
        "/v1/models?limit=100"
    } else {
        "/models"
    };
    ModelOp::Send {
        request,
        method: Method::Get,
        url: format!("{}{path}", place.base),
        headers: headers(place, key),
        body: Bytes::default(),
    }
}

/// The body for `prompt`, answered in `schema` (`requestBody`).
#[must_use]
pub fn body(provider: Provider, model: &str, prompt: &Prompt, schema: &Value) -> Value {
    let turn = |role: &str, said: &Sensitive| json!({"role": role, "content": said.expose()});
    let mut messages: Vec<Value> = prompt
        .earlier
        .iter()
        .flat_map(|e| [turn("user", &e.question), turn("assistant", &e.answer)])
        .collect();
    messages.push(turn("user", &prompt.user));
    if provider == Provider::Anthropic {
        return json!({
            "model": model,
            "max_tokens": MAX_TOKENS,
            "system": prompt.system.expose(),
            "messages": messages,
            "output_config": {"format": {"type": "json_schema", "schema": schema}},
        });
    }
    // OpenAI's own API takes only the newer name for its reasoning models; the others the old.
    let room = if provider == Provider::OpenAi {
        "max_completion_tokens"
    } else {
        "max_tokens"
    };
    messages.insert(0, turn("system", &prompt.system));
    json!({
        "model": model,
        room: MAX_TOKENS,
        "messages": messages,
        "response_format": {
            "type": "json_schema",
            "json_schema": {"name": "answer", "strict": true, "schema": schema},
        },
    })
}

/// The request with `body` to `place`.
pub(super) fn chat(request: u64, place: &Place, key: Option<&Sensitive>, body: &Value) -> ModelOp {
    let path = if place.provider == Provider::Anthropic {
        "/v1/messages"
    } else {
        "/chat/completions"
    };
    ModelOp::Send {
        request,
        method: Method::Post,
        url: format!("{}{path}", place.base),
        headers: headers(place, key),
        body: Bytes(body.to_string().into_bytes()),
    }
}

/// A server's answer as JSON, or what its status says went wrong.
fn reply(status: u16, body: &[u8]) -> Result<Value, Failure> {
    if (200..300).contains(&status) {
        return serde_json::from_slice(body).map_err(|_| Failure::new(FailureKind::Answer));
    }
    let kind = match status {
        401 | 403 => FailureKind::Key,
        404 => FailureKind::Model,
        429 => FailureKind::Rate,
        _ => FailureKind::Server,
    };
    let Ok(json) = serde_json::from_slice::<Value>(body) else {
        return Err(Failure::said(kind, Some(&String::from_utf8_lossy(body))));
    };
    let said = json
        .get("error")
        .and_then(|e| e.as_str().or_else(|| e.get("message")?.as_str()))
        .or_else(|| json.get("message")?.as_str());
    Err(Failure::said(kind, said))
}

/// The models' ids in the answer to [`models`].
pub(super) fn read_models(status: u16, body: &[u8]) -> Result<Vec<String>, Failure> {
    let json = reply(status, body)?;
    Ok(json
        .get("data")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|m| m.get("id")?.as_str())
        .filter(|id| !id.is_empty())
        .map(str::to_owned)
        .collect())
}

/// The JSON the model answered to [`chat`] (`answerText`, `parseAnswer`); not checked against the
/// schema.
pub(super) fn read_answer(provider: Provider, status: u16, body: &[u8]) -> Result<Value, Failure> {
    let json = reply(status, body)?;
    let text = if provider == Provider::Anthropic {
        // Declined, cut off, or not in the schema: whatever text there is isn't the answer.
        if let Some("refusal" | "max_tokens" | "schema_enforcement_failed") =
            json.get("stop_reason").and_then(Value::as_str)
        {
            return Err(Failure::new(FailureKind::Answer));
        }
        json.get("content")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter(|b| b.get("type").and_then(Value::as_str) == Some("text"))
            .filter_map(|b| b.get("text")?.as_str())
            .collect::<String>()
    } else {
        let choice = json.get("choices").and_then(|c| c.get(0));
        let message = choice.and_then(|c| c.get("message"));
        let field = |name: &str| message.and_then(|m| m.get(name)?.as_str());
        if let Some(refusal) = field("refusal").filter(|r| !r.is_empty()) {
            return Err(Failure::said(FailureKind::Answer, Some(refusal)));
        }
        if choice.and_then(|c| c.get("finish_reason")?.as_str()) == Some("length") {
            return Err(Failure::new(FailureKind::Answer));
        }
        field("content").unwrap_or_default().to_owned()
    };
    serde_json::from_str(unfenced(&text)).map_err(|_| Failure::new(FailureKind::Answer))
}

/// `text` without the code fence some local models put around it despite the schema.
fn unfenced(text: &str) -> &str {
    let text = text.trim();
    let Some(inside) = text.strip_prefix("```") else {
        return text;
    };
    let inside = match inside.split_at_checked(4) {
        Some((tag, rest)) if tag.eq_ignore_ascii_case("json") => rest,
        _ => inside,
    };
    inside.trim().trim_end_matches("```").trim_end()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn anthropic(reply: &Value) -> Result<Value, FailureKind> {
        read_answer(Provider::Anthropic, 200, reply.to_string().as_bytes()).map_err(|f| f.kind)
    }

    fn openai(reply: &Value) -> Result<Value, FailureKind> {
        read_answer(Provider::Ollama, 200, reply.to_string().as_bytes()).map_err(|f| f.kind)
    }

    #[test]
    fn anthropic_s_text_blocks_are_the_answer() {
        let good = json!({"stop_reason": "end_turn", "content": [
            {"type": "thinking", "thinking": "hm"},
            {"type": "text", "text": "{\"a\""},
            {"type": "text", "text": ":1}"},
        ]});
        assert_eq!(anthropic(&good), Ok(json!({"a": 1})));
        for stop in ["refusal", "max_tokens", "schema_enforcement_failed"] {
            let bad =
                json!({"stop_reason": stop, "content": [{"type": "text", "text": "{\"a\":1}"}]});
            assert_eq!(anthropic(&bad), Err(FailureKind::Answer), "{stop}");
        }
        assert_eq!(anthropic(&json!({})), Err(FailureKind::Answer));
    }

    #[test]
    fn the_others_first_choice_is_the_answer() {
        let with = |choice: Value| openai(&json!({"choices": [choice]}));
        for text in [
            "{\"a\":1}",
            "```json\n{\"a\":1}\n```",
            "```\n{\"a\":1}\n```",
            " ```JSON {\"a\":1}``` ",
        ] {
            let choice = json!({"finish_reason": "stop", "message": {"content": text}});
            assert_eq!(with(choice), Ok(json!({"a": 1})), "{text}");
        }
        for bad in [
            json!({"finish_reason": "length", "message": {"content": "{\"a\":1}"}}),
            json!({"message": {"refusal": "No.", "content": "{\"a\":1}"}}),
            json!({"message": {"content": "Sure! {"}}),
            json!({"message": {"content": null}}),
        ] {
            assert_eq!(with(bad.clone()), Err(FailureKind::Answer), "{bad}");
        }
        assert_eq!(openai(&json!({"choices": []})), Err(FailureKind::Answer));
    }

    #[test]
    fn a_status_says_what_went_wrong_in_the_server_s_words() {
        let failed = |status, body: &str| {
            let f = read_models(status, body.as_bytes()).unwrap_err();
            (f.kind, f.message.map(|m| m.expose().to_owned()))
        };
        let said = |s: &str| Some(s.to_owned());
        assert_eq!(
            failed(401, r#"{"error":{"message":"bad key"}}"#),
            (FailureKind::Key, said("bad key"))
        );
        assert_eq!(
            failed(404, r#"{"error":"no such model"}"#),
            (FailureKind::Model, said("no such model"))
        );
        assert_eq!(
            failed(429, r#"{"message":"slow down"}"#),
            (FailureKind::Rate, said("slow down"))
        );
        assert_eq!(failed(302, ""), (FailureKind::Server, None));
        let (kind, long) = failed(500, &"é".repeat(300));
        assert_eq!(kind, FailureKind::Server);
        assert_eq!(long.unwrap().chars().count(), MESSAGE_CHARS);
    }

    #[test]
    fn a_key_that_would_break_the_header_isn_t_one() {
        assert!(sendable("sk-ant-1_2.3"));
        for bad in ["", "a b", "a\r\nx-other: 1", "schlüssel"] {
            assert!(!sendable(bad), "{bad:?}");
        }
    }
}
