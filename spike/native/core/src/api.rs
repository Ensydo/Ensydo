//! The server's HTTP API (apps/server): JSON for auth and keys, msgpack for sync, a Bearer token.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::time::Duration;

pub const SYNC_PROTOCOL: u32 = 5;

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("{status}: {code}")]
    Status { status: u16, code: String },
    #[error("network: {0}")]
    Network(String),
    #[error("bad answer: {0}")]
    Decode(String),
}

pub struct Api {
    pub server: String,
    pub token: Option<String>,
    agent: ureq::Agent,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct ServerRecord {
    pub space_id: String,
    pub id: String,
    pub key_id: String,
    pub seq: u64,
    #[serde(with = "serde_bytes")]
    pub ciphertext: Vec<u8>,
    #[serde(default)]
    pub trashed: Option<bool>,
}

#[derive(Deserialize, Debug, Clone)]
pub struct Purged {
    pub space_id: String,
    pub id: String,
}

#[derive(Serialize)]
struct PullRequest<'a> {
    protocol: u32,
    cursors: &'a BTreeMap<String, u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    epoch: Option<&'a str>,
}

#[derive(Deserialize, Debug)]
pub struct PullResponse {
    #[serde(default)]
    pub records: Vec<ServerRecord>,
    #[serde(default)]
    pub purged: Vec<Purged>,
    #[serde(default)]
    pub cursors: BTreeMap<String, u64>,
    #[serde(default)]
    pub more: bool,
    #[serde(default)]
    pub epoch: Option<String>,
    #[serde(default)]
    pub restart: Option<bool>,
}

#[derive(Serialize, Debug)]
pub struct PushRecord {
    pub space_id: String,
    pub id: String,
    pub key_id: String,
    #[serde(with = "serde_bytes")]
    pub ciphertext: Vec<u8>,
    pub base_seq: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub create_only: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trashed: Option<bool>,
}

#[derive(Serialize)]
struct PushRequest<'a> {
    protocol: u32,
    records: &'a [PushRecord],
    purges: [u8; 0],
    delete_spaces: [u8; 0],
}

#[derive(Deserialize, Debug)]
pub struct Accepted {
    pub space_id: String,
    pub id: String,
    pub seq: u64,
}

#[derive(Deserialize, Debug)]
pub struct PushResponse {
    #[serde(default)]
    pub accepted: Vec<Accepted>,
    #[serde(default)]
    pub conflicts: Vec<ServerRecord>,
    #[serde(default)]
    pub refused: Option<Vec<String>>,
    #[serde(default)]
    pub paused: Option<Vec<String>>,
    #[serde(default)]
    pub full: Option<Vec<String>>,
}

fn error_of(status: u16, body: &str) -> ApiError {
    let code = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v["error"].as_str().map(str::to_string))
        .unwrap_or_else(|| body.chars().take(200).collect());
    ApiError::Status { status, code }
}

impl Api {
    pub fn new(server: &str, token: Option<String>) -> Self {
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(10))
            .timeout(Duration::from_secs(60))
            .user_agent("ensydo-native-spike/0.1")
            .build();
        Api { server: server.trim_end_matches('/').to_string(), token, agent }
    }

    fn req(&self, method: &str, path: &str) -> ureq::Request {
        let r = self.agent.request(method, &format!("{}{}", self.server, path));
        match &self.token {
            Some(t) => r.set("Authorization", &format!("Bearer {t}")),
            None => r,
        }
    }

    fn json(&self, method: &str, path: &str, body: Option<Value>) -> Result<Value, ApiError> {
        let r = self.req(method, path);
        let res = match body {
            Some(b) => r.send_json(b),
            None => r.call(),
        };
        match res {
            Ok(resp) => {
                let text = resp.into_string().map_err(|e| ApiError::Network(e.to_string()))?;
                if text.is_empty() {
                    return Ok(Value::Null);
                }
                serde_json::from_str(&text).map_err(|e| ApiError::Decode(e.to_string()))
            }
            Err(ureq::Error::Status(status, resp)) => Err(error_of(status, &resp.into_string().unwrap_or_default())),
            Err(e) => Err(ApiError::Network(e.to_string())),
        }
    }

    fn msgpack<T: for<'de> Deserialize<'de>>(&self, path: &str, body: &impl Serialize) -> Result<T, ApiError> {
        let bytes = rmp_serde::to_vec_named(body).map_err(|e| ApiError::Decode(e.to_string()))?;
        let res = self
            .req("POST", path)
            .set("Content-Type", "application/msgpack")
            .set("Accept", "application/msgpack")
            .send_bytes(&bytes);
        match res {
            Ok(resp) => {
                let mut buf = Vec::new();
                resp.into_reader().read_to_end(&mut buf).map_err(|e| ApiError::Network(e.to_string()))?;
                rmp_serde::from_slice(&buf).map_err(|e| ApiError::Decode(e.to_string()))
            }
            Err(ureq::Error::Status(status, resp)) => Err(error_of(status, &resp.into_string().unwrap_or_default())),
            Err(e) => Err(ApiError::Network(e.to_string())),
        }
    }

    /// POST /api/auth/password/params: (opslimit, memlimit) the account's keys are derived with.
    pub fn login_params(&self, email: &str) -> Result<(u32, u32), ApiError> {
        match self.json("POST", "/api/auth/password/params", Some(json!({ "email": email }))) {
            Ok(v) => Ok((
                v["kdf"]["opslimit"].as_u64().unwrap_or(3) as u32,
                v["kdf"]["memlimit"].as_u64().unwrap_or(64 << 20) as u32,
            )),
            Err(ApiError::Status { status: 404, .. }) => Ok((3, 64 << 20)),
            Err(e) => Err(e),
        }
    }

    pub fn login(&self, email: &str, auth_key: &str) -> Result<String, ApiError> {
        let v = self.json("POST", "/api/auth/password/login", Some(json!({ "email": email, "password": auth_key, "app": true })))?;
        if v.get("twoStep").is_some() {
            return Err(ApiError::Status { status: 401, code: "two_step_not_supported_in_spike".into() });
        }
        v["token"].as_str().map(str::to_string).ok_or_else(|| ApiError::Decode("no token".into()))
    }

    pub fn signup(&self, email: &str, auth_key: &str, opslimit: u32, memlimit: u32) -> Result<String, ApiError> {
        let body = json!({ "email": email, "password": auth_key, "app": true,
            "kdf": { "alg": "argon2id13", "opslimit": opslimit, "memlimit": memlimit } });
        let v = self.json("POST", "/api/auth/password/signup", Some(body))?;
        v["token"].as_str().map(str::to_string).ok_or_else(|| ApiError::Decode("no token".into()))
    }

    pub fn me(&self) -> Result<Value, ApiError> {
        self.json("GET", "/api/me", None)
    }

    /// GET /api/keys: Some((blob, rev)), None for an account without keys yet.
    pub fn keys(&self) -> Result<Option<(Value, u64)>, ApiError> {
        match self.json("GET", "/api/keys", None) {
            Ok(v) => Ok(Some((v["blob"].clone(), v["rev"].as_u64().unwrap_or(0)))),
            Err(ApiError::Status { status: 404, .. }) => Ok(None),
            Err(e) => Err(e),
        }
    }

    pub fn put_keys(&self, blob: &Value, rev: u64) -> Result<(), ApiError> {
        self.json("PUT", "/api/keys", Some(json!({ "blob": blob, "rev": rev }))).map(|_| ())
    }

    pub fn pull(&self, cursors: &BTreeMap<String, u64>, epoch: Option<&str>) -> Result<PullResponse, ApiError> {
        self.msgpack("/api/sync/pull", &PullRequest { protocol: SYNC_PROTOCOL, cursors, epoch })
    }

    pub fn push(&self, records: &[PushRecord]) -> Result<PushResponse, ApiError> {
        self.msgpack("/api/sync/push", &PushRequest { protocol: SYNC_PROTOCOL, records, purges: [], delete_spaces: [] })
    }
}

use std::io::Read;
