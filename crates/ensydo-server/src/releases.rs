//! The Android app's releases, served from this server (routes/releases.rs): releases.ts. They
//! live on a GitHub repo (`ANDROID_RELEASES`), which may be private, so phones ask the server they
//! use instead. The server reads the repo's release list, keeps the Android ones and points their
//! assets at itself: a version's release (`v1.2.3`, its text names its build, `ensydo-build: <n>`)
//! and the older per-commit `android-<build>` ones. Both reach the app as `android-<build>`. A
//! release that names the oldest Android its app runs on (`ensydo-android: <n>`) isn't offered to
//! an older phone. It
//! only ever fetches assets that list names, so it can't be used to reach anything else on the
//! repo's host. Nothing here needs trusting the server: APKs are signed with the release key.

use std::sync::{Arc, LazyLock, Mutex, PoisonError};
use std::time::Duration;

use axum::body::Body;
use ensydo_kernel::sync::transport::encode_uri_component;
use fancy_regex::Regex;
use http::{HeaderValue, Request, Response, StatusCode, header};
use http_body_util::BodyExt;
use serde::{Serialize, Serializer};
use serde_json::Value;
use tokio::sync::OnceCell;
use tokio::time::{Instant, timeout_at};
use url::Url;

use crate::config::{ReleasesConfig, js};
use crate::outbound::{self, Client};

/// How long a read release list is used before asking again; longer without a token, as
/// GitHub's API then allows 60 calls an hour per address (and a server's address may be shared).
const FRESH: Duration = Duration::from_secs(60);
const FRESH_ANONYMOUS: Duration = Duration::from_secs(5 * 60);
/// After a failure, the old list is served for this long at most.
const STALE: Duration = Duration::from_secs(24 * 60 * 60);
const MAX_RELEASES: u32 = 50;
/// How long reading the list may take, and a download.
const LIST_TIMEOUT: Duration = Duration::from_secs(10);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(5 * 60);
/// fetch's limit.
const MAX_REDIRECTS: usize = 20;
/// Far more than 50 releases' list takes.
const MAX_LIST_BYTES: usize = 32 * 1024 * 1024;

/// A JS number in JSON: integral ones below 1e21 in full, with the digits `JSON.stringify`
/// writes (`1e16` as `10000000000000000`); others as serde_json writes them.
#[expect(clippy::trivially_copy_pass_by_ref, reason = "serde's signature")]
fn js_json_number<S: Serializer>(n: &f64, s: S) -> Result<S::Ok, S::Error> {
    if *n == 0.0 {
        // -0 too.
        return s.serialize_i64(0);
    }
    if n.is_finite() && n.fract() == 0.0 && n.abs() < 1e21 {
        let digits = ryu_js::Buffer::new().format_finite(*n).to_owned();
        if let Ok(whole) = digits.parse::<i128>() {
            return s.serialize_i128(whole);
        }
    }
    s.serialize_f64(*n)
}

/// `String(n)` for a release's build (integral, finite).
fn js_string(n: f64) -> String {
    #[expect(clippy::cast_possible_truncation, reason = "integral and below 1e21")]
    if n.fract() == 0.0 && n.abs() < 1e21 {
        format!("{}", n as i128)
    } else {
        format!("{n:e}").replace('e', "e+")
    }
}

/// An asset as the app reads it (native/update.ts): `AppAsset`.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct AppAsset {
    /// The file's name.
    pub name: String,
    /// Its size in bytes.
    #[serde(serialize_with = "js_json_number")]
    pub size: f64,
    /// Where it downloads from: this server.
    pub browser_download_url: String,
}

/// A release as GitHub's API has it, cut to what the app reads: `AppRelease`.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct AppRelease {
    /// `android-<build>`
    pub tag_name: String,
    /// The download page.
    pub html_url: String,
    /// When it was published.
    pub published_at: String,
    /// Its files.
    pub assets: Vec<AppAsset>,
}

/// The release a new phone should install, for the download page: `LatestApp`.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct LatestApp {
    /// `android-<build>`
    pub tag: String,
    /// Its build.
    #[serde(serialize_with = "js_json_number")]
    pub build: f64,
    /// The app's version and commit, from the APK's file name.
    pub version: Option<String>,
    /// The commit.
    pub commit: Option<String>,
    /// The APK.
    pub apk: AppAsset,
    /// When it was published.
    pub published: String,
}

/// The apps besides the phone's: the desktop apps and the Wear OS watch app.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Platform {
    /// The Flatpak bundle.
    Linux,
    /// The Windows installer.
    Windows,
    /// The watch APK.
    Wear,
}

impl Platform {
    /// `linux`, `windows` or `wear`, as the route's path has it.
    #[must_use]
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "linux" => Some(Self::Linux),
            "windows" => Some(Self::Windows),
            "wear" => Some(Self::Wear),
            _ => None,
        }
    }

    fn pattern(self) -> &'static Regex {
        match self {
            Self::Linux => &LINUX,
            Self::Windows => &WINDOWS,
            Self::Wear => &WEAR,
        }
    }
}

/// Such an app's file in a release: `PlatformFile`.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct PlatformFile {
    /// `android-<build>`
    pub tag: String,
    /// From the file name.
    pub version: Option<String>,
    /// The file.
    pub file: AppAsset,
    /// When it was published.
    pub published: String,
}

#[derive(Debug, Clone)]
struct UpstreamAsset {
    name: String,
    size: f64,
    url: String,
    /// GitHub's API URL of the asset, which a private repo's files are read through.
    api: Option<String>,
}

#[derive(Debug, Clone)]
struct Upstream {
    tag: String,
    build: f64,
    /// The oldest Android its app runs on (`needs_android`).
    android: Option<u32>,
    published: String,
    assets: Vec<UpstreamAsset>,
}

impl Upstream {
    /// Whether a phone with this Android can install its app; one that didn't say can.
    fn runs_on(&self, api: Option<u32>) -> bool {
        api.zip(self.android).is_none_or(|(api, min)| api >= min)
    }
}

#[expect(
    clippy::expect_used,
    reason = "the patterns are constants, checked by the tests"
)]
fn regex(pattern: &str) -> Regex {
    Regex::new(pattern).expect("a valid pattern")
}

const VERSION: &str = r"([0-9]+\.[0-9]+\.[0-9]+(?:\+[0-9]+)?)";
static LINUX: LazyLock<Regex> =
    LazyLock::new(|| regex(&format!(r"^ensydo-{VERSION}-x86_64\.flatpak$")));
static WINDOWS: LazyLock<Regex> =
    LazyLock::new(|| regex(&format!(r"^ensydo-{VERSION}-x64-setup\.exe$")));
static WEAR: LazyLock<Regex> =
    LazyLock::new(|| regex(&format!(r"^ensydo-{VERSION}-[0-9a-f]{{7,40}}-wear\.apk$")));
/// The phone's APK: `ensydo-<version>-<commit>-<variant>.apk`.
static APK_NAME: LazyLock<Regex> = LazyLock::new(|| {
    regex(&format!(
        r"^ensydo-{VERSION}-([0-9a-f]{{7,40}})-[a-z]+\.apk$"
    ))
});

fn group(re: &Regex, text: &str, n: usize) -> Option<String> {
    re.captures(text)
        .ok()
        .flatten()
        .and_then(|c| c.get(n))
        .map(|m| m.as_str().to_owned())
}

/// `^android-\d+$`'s number.
fn android_build(tag: &str) -> Option<f64> {
    let digits = tag.strip_prefix("android-")?;
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok()
}

/// `^v\d+\.\d+\.\d+$`
fn version_tag(tag: &str) -> bool {
    tag.strip_prefix('v').is_some_and(|rest| {
        let parts: Vec<&str> = rest.split('.').collect();
        parts.len() == 3
            && parts
                .iter()
                .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
    })
}

const fn line_break(c: char) -> bool {
    matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

/// `/^ensydo-build: (\d+)\s*$/m.exec(body)?.[1]`, for the key `ensydo-build: `: a line
/// `<key><n>`, whitespace after it up to the line's end.
fn number_line<'a>(body: &'a str, key: &str) -> Option<&'a str> {
    let starts = std::iter::once(0).chain(
        body.char_indices()
            .filter(|&(_, c)| line_break(c))
            .map(|(i, c)| i + c.len_utf8()),
    );
    starts.into_iter().find_map(|start| {
        let rest = body.get(start..)?.strip_prefix(key)?;
        let digits_end = rest
            .bytes()
            .position(|b| !b.is_ascii_digit())
            .unwrap_or(rest.len());
        let digits = rest.get(..digits_end).filter(|d| !d.is_empty())?;
        // `\s*$`: the whitespace after it reaches a line break or the end.
        let after = rest.get(digits_end..)?;
        let mut space = after.chars().take_while(|&c| js::is_ws(c));
        let ends = space.any(line_break) || after.chars().all(js::is_ws);
        ends.then_some(digits)
    })
}

/// A release's build: from an `android-<build>` tag, or the `ensydo-build: <n>` line of a
/// version's release (`v1.2.3`); `None` (NaN) for anything else: `releaseBuild`.
#[must_use]
pub fn release_build(tag: &str, body: &Value) -> Option<f64> {
    if let Some(build) = android_build(tag) {
        return Some(build);
    }
    if !version_tag(tag) {
        return None;
    }
    let digits = number_line(body.as_str()?, "ensydo-build: ")?;
    digits.parse::<f64>().ok().filter(|n| n.is_finite())
}

/// The oldest Android a release's app runs on, as its API level: the `ensydo-android: <n>` line of
/// its text (packages/release release-notes.ts, from the app's build.gradle). `None`: it says none.
fn needs_android(body: &Value) -> Option<u32> {
    number_line(body.as_str()?, "ensydo-android: ")?
        .parse()
        .ok()
}

/// The newest API level of the Android an old app's request came from (gXgCnBpY). The Capacitor
/// app offers every newer build, whatever the phone, and asks with Android's own user agent:
/// `Dalvik/2.1.0 (Linux; U; Android 7.1.1; …)`. `None` for anything else.
#[must_use]
pub fn android_api(user_agent: &str) -> Option<u32> {
    let version = user_agent
        .strip_prefix("Dalvik/")?
        .split_once("; Android ")?
        .1;
    let end = version
        .bytes()
        .position(|b| !b.is_ascii_digit())
        .unwrap_or(version.len());
    let major: u32 = version.get(..end)?.parse().ok()?;
    Some(match major {
        ..=4 => return None,
        5 => 22,
        6 => 23,
        7 => 25,
        8 => 27,
        9..=11 => major + 19,
        12.. => major.checked_add(20)?,
    })
}

/// JS truthiness.
fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

/// `Number(x) || 0` for an asset's size.
fn size_of(value: Option<&Value>) -> f64 {
    let n = match value {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(s)) => js::number(s),
        Some(Value::Bool(true)) => 1.0,
        Some(Value::Array(items)) => match items.as_slice() {
            [] => 0.0,
            [one] => size_of(Some(one)),
            _ => f64::NAN,
        },
        _ => f64::NAN,
    };
    if n.is_nan() { 0.0 } else { n }
}

/// The phone's APK, not the watch's.
fn is_apk(name: &str) -> bool {
    name.ends_with(".apk") && !name.ends_with("-wear.apk")
}

/// `repoApi`: GitHub's API URL of a repo from its web URL.
#[must_use]
pub fn repo_api(repo: &Url) -> String {
    let path = repo.path().trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    format!("https://api.github.com/repos{path}")
}

/// The Android releases of a repo: `Releases`.
#[derive(Debug)]
pub struct Releases {
    api: String,
    token: Option<String>,
    app_url: Url,
    client: Client,
    cache: Mutex<Cache>,
}

/// One read of the list, shared by everyone asking while it runs (`pending`).
type Read = Arc<OnceCell<Result<Arc<Vec<Upstream>>, String>>>;

/// The last list read and when, and the read under way.
#[derive(Debug, Default)]
struct Cache {
    list: Option<(Instant, Arc<Vec<Upstream>>)>,
    pending: Option<Read>,
}

impl Releases {
    /// The releases of `config`'s repo, with their assets served from `app_url`.
    #[must_use]
    pub fn new(config: &ReleasesConfig, app_url: Url, client: Client) -> Self {
        Self {
            api: repo_api(&config.repo),
            token: config.token.clone(),
            app_url,
            client,
            cache: Mutex::default(),
        }
    }

    /// Reads the list from another API URL than GitHub's (tests).
    #[must_use]
    pub fn with_api(mut self, api: String) -> Self {
        self.api = api;
        self
    }

    /// The Android releases, newest first; an error when they can't be read at all.
    /// Who asks while a read runs waits for that read and gets its result, its error too, as
    /// TS's `pending` promise; if the request that started it is gone, a waiter carries it on.
    async fn upstream(&self) -> Result<Arc<Vec<Upstream>>, String> {
        let now = Instant::now();
        let fresh = if self.token.is_some() {
            FRESH
        } else {
            FRESH_ANONYMOUS
        };
        let read = {
            let mut cache = self.cache.lock().unwrap_or_else(PoisonError::into_inner);
            if let Some((at, releases)) = cache.list.as_ref()
                && now.duration_since(*at) < fresh
            {
                return Ok(Arc::clone(releases));
            }
            Arc::clone(cache.pending.get_or_insert_with(Read::default))
        };
        let result = read
            .get_or_init(|| async { self.read().await.map(Arc::new) })
            .await
            .clone();
        let mut cache = self.cache.lock().unwrap_or_else(PoisonError::into_inner);
        if cache
            .pending
            .as_ref()
            .is_some_and(|p| Arc::ptr_eq(p, &read))
        {
            cache.pending = None;
        }
        match result {
            Ok(releases) => {
                cache.list = Some((Instant::now(), Arc::clone(&releases)));
                Ok(releases)
            }
            Err(err) => match cache.list.as_ref() {
                Some((at, releases)) if now.duration_since(*at) < STALE => Ok(Arc::clone(releases)),
                _ => Err(err),
            },
        }
    }

    /// A GET as fetch makes it: redirects followed (at most 20), the token dropped for good at
    /// the first one to another origin (even if a later one comes back).
    async fn get(
        &self,
        url: &str,
        accept: Option<&'static str>,
        deadline: Instant,
    ) -> Result<Response<Body>, String> {
        let mut url = Url::parse(url).map_err(|err| err.to_string())?;
        let origin = url.origin();
        let mut send_token = true;
        for _hop in 0..=MAX_REDIRECTS {
            send_token = send_token && url.origin() == origin;
            let mut req = Request::get(url.as_str()).header(header::USER_AGENT, "node");
            if let Some(accept) = accept {
                req = req.header(header::ACCEPT, accept);
            }
            if let Some(token) = &self.token
                && send_token
            {
                req = req.header(header::AUTHORIZATION, format!("token {token}"));
            }
            let req = req
                .body(outbound::Body::empty())
                .map_err(|err| err.to_string())?;
            let res = self
                .client
                .send(req, deadline)
                .await
                .map_err(|err| err.to_string())?;
            let redirect = matches!(res.status().as_u16(), 301 | 302 | 303 | 307 | 308);
            let location = res.headers().get(header::LOCATION).cloned();
            match (redirect, location) {
                (true, Some(location)) => {
                    let location = location.to_str().map_err(|err| err.to_string())?;
                    url = url.join(location).map_err(|err| err.to_string())?;
                }
                _ => return Ok(res),
            }
        }
        Err("redirect count exceeded".to_owned())
    }

    async fn read(&self) -> Result<Vec<Upstream>, String> {
        let deadline = Instant::now() + LIST_TIMEOUT;
        let url = format!("{}/releases?per_page={MAX_RELEASES}", self.api);
        let res = self
            .get(&url, Some("application/vnd.github+json"), deadline)
            .await?;
        if !res.status().is_success() {
            return Err(format!("releases: {}", res.status().as_u16()));
        }
        let bytes = outbound::read_body(res.into_body(), MAX_LIST_BYTES, deadline)
            .await
            .map_err(|err| err.to_string())?;
        let body: Value = serde_json::from_slice(&bytes).map_err(|err| err.to_string())?;
        let Value::Array(items) = body else {
            return Err("releases: not a list".to_owned());
        };
        let mut releases = Vec::new();
        for (index, r) in items.iter().enumerate() {
            // `r.tag_name` of null throws.
            if r.is_null() {
                return Err("releases: a release is null".to_owned());
            }
            let field = |name: &str| r.get(name).unwrap_or(&Value::Null);
            let Some(tag) = field("tag_name").as_str() else {
                continue;
            };
            if truthy(field("draft")) || truthy(field("prerelease")) {
                continue;
            }
            let Some(build) = release_build(tag, field("body")) else {
                continue;
            };
            let version = tag.starts_with('v');
            let assets = match field("assets") {
                Value::Null => Vec::new(),
                Value::Array(list) => {
                    // `a.name` of null throws.
                    if list.iter().any(Value::is_null) {
                        return Err("releases: an asset is null".to_owned());
                    }
                    list.iter()
                        .filter_map(|a| {
                            let name = a.get("name")?.as_str()?;
                            let url = a.get("browser_download_url")?.as_str()?;
                            Some(UpstreamAsset {
                                name: name.to_owned(),
                                size: size_of(a.get("size")),
                                url: url.to_owned(),
                                api: a.get("url").and_then(Value::as_str).map(str::to_owned),
                            })
                        })
                        .collect()
                }
                // `.flatMap` of something else throws.
                _ => return Err("releases: assets is not a list".to_owned()),
            };
            // A version's release gets its APK a while after it's made (none if that build failed).
            if version && !assets.iter().any(|a| is_apk(&a.name)) {
                continue;
            }
            let published = field("published_at")
                .as_str()
                .unwrap_or_default()
                .to_owned();
            let tag = format!("android-{}", js_string(build));
            releases.push((
                index,
                version,
                Upstream {
                    tag,
                    build,
                    android: needs_android(field("body")),
                    published,
                    assets,
                },
            ));
        }
        // Newest first; of a version's release and a per-commit one of the same build, the
        // version's (a stable sort, as Array#sort).
        releases
            .sort_by(|(_, av, a), (_, bv, b)| b.build.total_cmp(&a.build).then_with(|| bv.cmp(av)));
        let mut out: Vec<Upstream> = Vec::new();
        for (_, _, r) in releases {
            if out.last().is_none_or(|last| last.tag != r.tag) {
                out.push(r);
            }
        }
        Ok(out)
    }

    fn asset(&self, tag: &str, a: &UpstreamAsset) -> AppAsset {
        let path = format!(
            "/api/app/download/{}/{}",
            encode_uri_component(tag),
            encode_uri_component(&a.name)
        );
        AppAsset {
            name: a.name.clone(),
            size: a.size,
            browser_download_url: self.app_url.join(&path).map_or(path, |u| u.to_string()),
        }
    }

    /// The releases with their assets on this server, newest first, for the app's updater.
    /// For a phone whose Android (`api`) is known, only those it can install, and none when the
    /// download page, which can't tell the phone, would give it another (`latest`).
    /// It asks only where Google Play didn't install it, so its page is the one with the APK
    /// (`?apk`), also when the app is on Play: Play can't update an app that has another key, and may
    /// not one it didn't install.
    ///
    /// # Errors
    /// The list can't be read, and no recent one is kept.
    pub async fn releases(
        &self,
        api: Option<u32>,
        server_build: u64,
    ) -> Result<Vec<AppRelease>, String> {
        let page = self
            .app_url
            .join("/android?apk")
            .map_or_else(|_| "/android?apk".to_owned(), |u| u.to_string());
        let list = self.upstream().await?;
        if pick(&list, |a| is_apk(&a.name), server_build).is_some_and(|(r, _)| !r.runs_on(api)) {
            return Ok(Vec::new());
        }
        Ok(list
            .iter()
            .filter(|r| r.runs_on(api))
            .map(|r| AppRelease {
                tag_name: r.tag.clone(),
                html_url: page.clone(),
                published_at: r.published.clone(),
                assets: r.assets.iter().map(|a| self.asset(&r.tag, a)).collect(),
            })
            .collect())
    }

    /// The newest release with an APK that this server runs the code of (`server_build`); when
    /// it runs none of them (or doesn't know its build), the newest: `latest`.
    ///
    /// # Errors
    /// The list can't be read.
    pub async fn latest(&self, server_build: u64) -> Result<Option<LatestApp>, String> {
        let list = self.upstream().await?;
        let Some((r, apk)) = pick(&list, |a| is_apk(&a.name), server_build) else {
            return Ok(None);
        };
        Ok(Some(LatestApp {
            tag: r.tag.clone(),
            build: android_build(&r.tag).unwrap_or(f64::NAN),
            version: group(&APK_NAME, &apk.name, 1),
            commit: group(&APK_NAME, &apk.name, 2),
            apk: self.asset(&r.tag, apk),
            published: r.published.clone(),
        }))
    }

    /// The newest release's file of a desktop app or the watch app, by the same rule: `file`.
    ///
    /// # Errors
    /// The list can't be read.
    pub async fn file(
        &self,
        platform: Platform,
        server_build: u64,
    ) -> Result<Option<PlatformFile>, String> {
        let re = platform.pattern();
        let list = self.upstream().await?;
        let named = |a: &UpstreamAsset| re.is_match(&a.name).unwrap_or(false);
        let Some((r, file)) = pick(&list, named, server_build) else {
            return Ok(None);
        };
        Ok(Some(PlatformFile {
            tag: r.tag.clone(),
            version: group(re, &file.name, 1),
            file: self.asset(&r.tag, file),
            published: r.published.clone(),
        }))
    }

    /// The asset from the repo, if a release in the list has it; `None`: no such asset.
    ///
    /// # Errors
    /// The list or the asset can't be read.
    pub async fn download(&self, tag: &str, name: &str) -> Result<Option<Response<Body>>, String> {
        let list = self.upstream().await?;
        let Some(asset) = list
            .iter()
            .find(|r| r.tag == tag)
            .and_then(|r| r.assets.iter().find(|a| a.name == name))
        else {
            return Ok(None);
        };
        let deadline = Instant::now() + DOWNLOAD_TIMEOUT;
        // A private repo's files come only through the API (which redirects to the file, and the
        // token stays behind on that other host); a public one's from their links.
        let api = self.token.as_ref().and(asset.api.as_ref());
        let res = match api {
            Some(api) => {
                self.get(api, Some("application/octet-stream"), deadline)
                    .await?
            }
            None => self.get(&asset.url, None, deadline).await?,
        };
        // A 204 or 205 has no body in fetch (`!res.body` throws).
        if !res.status().is_success() || matches!(res.status().as_u16(), 204 | 205) {
            return Err(format!("asset {tag}/{name}: {}", res.status().as_u16()));
        }
        let length = res.headers().get(header::CONTENT_LENGTH).cloned();
        let filename: String = name.chars().filter(|c| !matches!(c, '"' | '\\')).collect();
        let disposition: Vec<u8> = format!("attachment; filename=\"{filename}\"")
            .chars()
            .map(|c| u8::try_from(u32::from(c)).unwrap_or(0))
            .collect();
        let disposition = HeaderValue::from_bytes(&disposition)
            .map_err(|_| format!("asset {tag}/{name}: a name no header takes"))?;
        let mut out = Response::new(deadline_body(res.into_body(), deadline));
        *out.status_mut() = StatusCode::OK;
        let headers = out.headers_mut();
        headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static(content_type(name)),
        );
        headers.insert(header::CONTENT_DISPOSITION, disposition);
        // A release's assets never change (a new build is a new tag).
        headers.insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=86400, immutable"),
        );
        if let Some(length) = length {
            headers.insert(header::CONTENT_LENGTH, length);
        }
        Ok(Some(out))
    }
}

/// A body that fails at `deadline` (fetch's `AbortSignal.timeout` covers the body too).
fn deadline_body(body: Body, deadline: Instant) -> Body {
    let frames = futures_util::stream::unfold(Some(body), move |body| async move {
        let mut body = body?;
        match timeout_at(deadline, body.frame()).await {
            Err(_) => Some((Err(std::io::Error::other("download timed out")), None)),
            Ok(None) => None,
            Ok(Some(Err(err))) => Some((Err(std::io::Error::other(err)), None)),
            Ok(Some(Ok(frame))) => {
                let data = frame.into_data().unwrap_or_default();
                Some((Ok(data), Some(body)))
            }
        }
    });
    Body::from_stream(frames)
}

/// The newest release with such an asset that the server runs the code of; when it runs none of
/// them (or doesn't know its build), the newest: `pick`.
fn pick(
    releases: &[Upstream],
    has: impl Fn(&UpstreamAsset) -> bool,
    server_build: u64,
) -> Option<(&Upstream, &UpstreamAsset)> {
    let with_it: Vec<(&Upstream, &UpstreamAsset)> = releases
        .iter()
        .filter_map(|r| r.assets.iter().find(|a| has(a)).map(|a| (r, a)))
        .collect();
    #[expect(
        clippy::cast_precision_loss,
        reason = "build numbers are far below 2^53"
    )]
    let server = server_build as f64;
    let runs = (server_build > 0)
        .then(|| {
            with_it
                .iter()
                .find(|(r, _)| android_build(&r.tag).is_some_and(|b| b <= server))
        })
        .flatten();
    runs.or_else(|| with_it.first()).copied()
}

fn content_type(name: &str) -> &'static str {
    if name.ends_with(".apk") {
        "application/vnd.android.package-archive"
    } else if name.ends_with(".json") {
        "application/json"
    } else if name.ends_with(".zip") {
        "application/zip"
    } else if name.ends_with(".flatpak") {
        "application/vnd.flatpak"
    } else if name.ends_with(".exe") {
        "application/vnd.microsoft.portable-executable"
    } else {
        "application/octet-stream"
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_release_s_build_comes_from_its_tag_or_its_text() {
        assert_eq!(release_build("android-12", &Value::Null), Some(12.0));
        let notes = json!("notes\n\nensydo-build: 1093\n");
        assert_eq!(release_build("v0.575.0", &notes), Some(1093.0));
        assert_eq!(release_build("v0.575.0", &json!("no build line")), None);
        assert_eq!(release_build("extension", &json!("ensydo-build: 5")), None);
        // `\s*$` with the `m` flag: spaces, then a line's end.
        assert_eq!(
            release_build("v1.0.0", &json!("ensydo-build: 7  \r\nmore")),
            Some(7.0)
        );
        assert_eq!(release_build("v1.0.0", &json!("ensydo-build: 7 x")), None);
        assert_eq!(release_build("v1.0.0", &json!("x ensydo-build: 7")), None);
        assert_eq!(
            release_build("v1.0.0", &json!("ensydo-build: 7")),
            Some(7.0)
        );
        assert_eq!(release_build("v1.0.0", &json!(7)), None);
        assert_eq!(release_build("v1.0", &json!("ensydo-build: 7")), None);
    }

    #[test]
    fn the_android_an_app_needs_and_a_phone_has() {
        assert_eq!(
            needs_android(&json!("x\n\nensydo-android: 26\nensydo-build: 7\n")),
            Some(26)
        );
        for none in [
            json!("ensydo-build: 7"),
            json!("ensydo-android: 8.0"),
            Value::Null,
        ] {
            assert_eq!(needs_android(&none), None);
        }
        let of = |v: &str| {
            android_api(&format!(
                "Dalvik/2.1.0 (Linux; U; Android {v}; Pixel Build/X)"
            ))
        };
        assert_eq!(of("7.0"), Some(25));
        assert_eq!(of("7.1.1"), Some(25));
        assert_eq!(of("8.0.0"), Some(27));
        assert_eq!(of("9"), Some(28));
        assert_eq!(of("11"), Some(30));
        assert_eq!(of("12"), Some(32));
        assert_eq!(of("16"), Some(36));
        assert_eq!(of("17"), Some(37));
        for unknown in ["Baklava", "", "4294967295", "2.3"] {
            assert_eq!(of(unknown), None, "{unknown}");
        }
        // Browsers name an Android that isn't the phone's ("Android 10; K").
        assert_eq!(
            android_api("Mozilla/5.0 (Linux; Android 7.0; K) Chrome/119"),
            None
        );
        assert_eq!(android_api("Dalvik/2.1.0"), None);
        assert_eq!(android_api(""), None);
    }

    #[test]
    fn file_names_give_versions() {
        assert_eq!(
            group(&LINUX, "ensydo-0.624.1-x86_64.flatpak", 1).as_deref(),
            Some("0.624.1")
        );
        assert_eq!(
            group(&WINDOWS, "ensydo-0.12.0+3-x64-setup.exe", 1).as_deref(),
            Some("0.12.0+3")
        );
        assert!(WEAR.is_match("ensydo-0.14.0-abcdef0-wear.apk").unwrap());
        assert_eq!(
            group(&APK_NAME, "ensydo-0.14.0-abcdef0-play.apk", 2).as_deref(),
            Some("abcdef0")
        );
        assert!(!APK_NAME.is_match("ensydo-12.apk").unwrap());
        assert!(is_apk("ensydo-12.apk") && !is_apk("ensydo-0.14.0-abcdef0-wear.apk"));
    }

    #[test]
    fn the_repo_s_api() {
        let api = |u: &str| repo_api(&Url::parse(u).unwrap());
        assert_eq!(
            api("https://github.com/Ensydo/Ensydo/"),
            "https://api.github.com/repos/Ensydo/Ensydo"
        );
        assert_eq!(
            api("https://github.com/a/b.git"),
            "https://api.github.com/repos/a/b"
        );
    }

    #[test]
    fn numbers_as_js_writes_them() {
        assert_eq!(js_string(12.0), "12");
        assert_eq!(serde_json::to_string(&json!(null)).unwrap(), "null");
        let asset = AppAsset {
            name: "a".into(),
            size: 3.0,
            browser_download_url: "u".into(),
        };
        assert_eq!(
            serde_json::to_string(&asset).unwrap(),
            r#"{"name":"a","size":3,"browser_download_url":"u"}"#
        );
        assert!((size_of(Some(&json!("0x10"))) - 16.0).abs() < f64::EPSILON);
        assert!(size_of(Some(&json!({}))).abs() < f64::EPSILON);
    }
}
