//! The web app on the API's origin: a port of `apps/server/src/static.ts` (`withStatic`, which
//! the image runs when `STATIC_DIR` is set). The API's router answers `/api/*` and
//! `/.well-known/assetlinks.json`; everything else comes from the build directory: the files
//! (with the build's `.br` / `.gz` siblings for browsers that accept them), `index.html` for the
//! client-side routes, and the security headers and the Content-Security-Policy around all of it.
//!
//! Not ported: `Range` requests and `zstd` siblings (the build writes only `.br` and `.gz`,
//! precompress.ts), and gzip of the API's answers (`compress({ encoding: 'gzip' })`).

use std::path::{Path, PathBuf};
use std::time::SystemTime;

use axum::body::{Body, Bytes};
use axum::extract::{Request, State};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use base64ct::{Base64, Encoding};
use http::request::Parts;
use http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use sha2::{Digest, Sha256};
use tokio::io::AsyncReadExt;
use url::Url;

use crate::config::{ModelsConfig, S3Config};

/// Where Ask may send from the web app: static.ts `AI_ORIGINS` (apps/web lib/ai/providers.ts
/// `WEB_ORIGINS`).
pub const AI_ORIGINS: [&str; 7] = [
    "https://api.anthropic.com",
    "https://api.openai.com",
    "https://api.mistral.ai",
    "http://localhost:11434",
    "http://127.0.0.1:11434",
    "http://localhost:1234",
    "http://127.0.0.1:1234",
];

/// static.ts `STAGE_QUERY`: the motion lab's stage, the only page that may be framed (by this
/// origin).
pub const STAGE_QUERY: &str = "motion-stage";

/// static.ts `VIEW_LINK_PREVIEW`: what link previews of a read-only link say.
pub const VIEW_LINK_PREVIEW: &str = "A list shared on Ensydo";

/// The built web app and what serves it: static.ts `withStatic`'s closure over its arguments.
#[derive(Debug)]
pub struct StaticFiles {
    /// The build directory, canonical: nothing outside it is ever opened.
    root: PathBuf,
    /// MODEL_DIR, only when the models are served from here (no MODEL_URL, no downloads bucket).
    models_dir: Option<PathBuf>,
    https: bool,
    csp: HeaderValue,
    stage_csp: HeaderValue,
    view_html: String,
}

impl StaticFiles {
    /// Reads `index.html` of the build in `dir` and works out the policies: the start of
    /// static.ts `withStatic`. `https`: the app URL is https (HSTS).
    ///
    /// # Errors
    /// No `index.html` in `dir`, or a setting that doesn't make a header.
    pub async fn new(
        dir: &str,
        https: bool,
        models: &ModelsConfig,
        downloads: Option<&S3Config>,
    ) -> Result<Self, String> {
        let root = tokio::fs::canonicalize(dir)
            .await
            .map_err(|e| format!("STATIC_DIR {dir}: {e}"))?;
        let bytes = tokio::fs::read(root.join("index.html"))
            .await
            .map_err(|e| format!("STATIC_DIR {dir}: index.html: {e}"))?;
        let index_html = String::from_utf8_lossy(&bytes).into_owned();
        let source = model_source(models, downloads);
        let policy = |framed_by: &str| {
            HeaderValue::from_str(&content_security_policy(
                &index_html,
                framed_by,
                source.as_deref(),
            ))
            .map_err(|e| e.to_string())
        };
        let models_dir = match (&models.dir, &models.url, downloads) {
            (Some(dir), None, None) => Some(
                tokio::fs::canonicalize(dir)
                    .await
                    .map_err(|e| format!("MODEL_DIR {dir}: {e}"))?,
            ),
            _ => None,
        };
        Ok(Self {
            csp: policy("'none'")?,
            stage_csp: policy("'self'")?,
            view_html: viewer_html(&index_html),
            root,
            models_dir,
            https,
        })
    }

    /// The answer for a request the API doesn't take (`/api/*` and the assetlinks path are the
    /// caller's): the part of static.ts `withStatic` after `app.route('/', api)`.
    pub async fn serve(&self, req: &Parts) -> Response {
        let path = req.uri.path();
        let method = &req.method;
        if method != Method::GET && method != Method::HEAD {
            return finish(
                req,
                (StatusCode::NOT_FOUND, "404 Not Found").into_response(),
            );
        }
        // `/models/<hash>.gz` of MODEL_DIR (`app.get('/models/:file{[0-9a-f]{64}\\.gz}')`).
        if let Some(models) = &self.models_dir
            && let Some(name) = path.strip_prefix("/models/")
        {
            return model_file(models, name, req).await;
        }
        finish(req, self.site(req).await)
    }

    /// The files, the 404s and the app page: static.ts' `serveStatic` and the `app.get`s after it.
    async fn site(&self, req: &Parts) -> Response {
        let path = req.uri.path();
        let head = req.method == Method::HEAD;
        if let Some(rel) = decode(path).and_then(|p| relative(&p, path.ends_with('/')))
            && let Some(res) = serve_file(&self.root, &rel, &req.headers, head).await
        {
            return res;
        }
        // A missing file (e.g. code of the previous version, asked for by a page still running
        // it) is a 404, not index.html: HTML in place of a script breaks the page, and must not
        // be cached as that script.
        if path == "/_app" || path.starts_with("/_app/") {
            return (
                StatusCode::NOT_FOUND,
                [(header::CACHE_CONTROL, "no-store")],
                "Not found",
            )
                .into_response();
        }
        if has_extension(path) {
            return (StatusCode::NOT_FOUND, "Not found").into_response();
        }
        // A list's read-only link (/s/<token>#<secret>; /v/ links made earlier): kept out of
        // search engines, with a neutral preview.
        if path.starts_with("/s/") || path.starts_with("/v/") {
            let body = if head {
                Body::empty()
            } else {
                Body::from(self.view_html.clone())
            };
            return Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "text/html; charset=UTF-8")
                .header("X-Robots-Tag", "noindex, nofollow")
                .header(header::CACHE_CONTROL, "no-cache")
                .body(body)
                .unwrap_or_default();
        }
        serve_file(&self.root, Path::new("index.html"), &req.headers, head)
            .await
            .unwrap_or_else(|| (StatusCode::NOT_FOUND, "404 Not Found").into_response())
    }
}

/// static.ts' first middleware, around the whole app: the security headers on every response,
/// and the CSP on HTML. `State` is the files the policies come from.
pub async fn security_headers(
    State(files): State<std::sync::Arc<StaticFiles>>,
    req: Request,
    next: Next,
) -> Response {
    let stage = req.uri().path() == "/"
        && req.uri().query().is_some_and(|q| {
            q.split('&')
                .any(|p| p.split('=').next() == Some(STAGE_QUERY))
        });
    let mut res = next.run(req).await;
    let headers = res.headers_mut();
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    if files.https {
        headers.insert(
            header::STRICT_TRANSPORT_SECURITY,
            HeaderValue::from_static("max-age=31536000"),
        );
    }
    let html = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|t| t.starts_with("text/html"));
    if html {
        let csp = if stage { &files.stage_csp } else { &files.csp };
        headers.insert(header::CONTENT_SECURITY_POLICY, csp.clone());
        if stage {
            headers.insert(
                header::X_FRAME_OPTIONS,
                HeaderValue::from_static("SAMEORIGIN"),
            );
        }
    }
    res
}

/// The bodies of the inline scripts of `html` (those without a `src`): the matches of static.ts
/// `contentSecurityPolicy`'s `/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g`, scanned by hand
/// (the regex crate has no Unicode word boundary here).
fn inline_scripts(html: &str) -> Vec<&str> {
    let bytes = html.as_bytes();
    let mut found = Vec::new();
    let mut from = 0;
    while let Some(rel) = html.get(from..).and_then(|t| t.find("<script")) {
        let start = from + rel;
        let tag = start + "<script".len();
        let Some(gt) = html.get(tag..).and_then(|t| t.find('>')).map(|g| tag + g) else {
            break;
        };
        // `(?![^>]*\bsrc=)`: a `src=` in the tag, not glued to a word before it.
        let has_src = (tag..gt).any(|i| {
            bytes.get(i..).is_some_and(|t| t.starts_with(b"src="))
                && i.checked_sub(1)
                    .and_then(|p| bytes.get(p))
                    .is_none_or(|c| !(c.is_ascii_alphanumeric() || *c == b'_'))
        });
        let body = gt + 1;
        let end = html.get(body..).and_then(|t| t.find("</script>"));
        match (has_src, end) {
            (false, Some(len)) => {
                found.extend(html.get(body..body + len));
                from = body + len + "</script>".len();
            }
            _ => from = start + 1,
        }
    }
    found
}

/// static.ts `contentSecurityPolicy`: an injected script could read the decrypted data, so only
/// this origin's files and index.html's inline scripts (by hash) run.
#[must_use]
pub fn content_security_policy(
    index_html: &str,
    framed_by: &str,
    model_source: Option<&str>,
) -> String {
    let inline: Vec<String> = inline_scripts(index_html)
        .into_iter()
        .map(|code| {
            let hash = Sha256::digest(code.as_bytes());
            format!("'sha256-{}'", Base64::encode_string(&hash))
        })
        .collect();
    let ai = AI_ORIGINS.join(" ");
    let model = model_source.map_or_else(String::new, |s| format!(" {s}"));
    [
        "default-src 'self'".to_owned(),
        format!("connect-src 'self' https://api.todoist.com https://app.ensydo.com {ai}{model}"),
        format!("script-src 'self' 'wasm-unsafe-eval' {}", inline.join(" "))
            .trim()
            .to_owned(),
        "style-src 'self' 'unsafe-inline'".to_owned(),
        "img-src 'self' data: blob:".to_owned(),
        "media-src 'self' blob:".to_owned(),
        "worker-src 'self' blob:".to_owned(),
        "object-src 'none'".to_owned(),
        "base-uri 'none'".to_owned(),
        "form-action 'self'".to_owned(),
        format!("frame-ancestors {framed_by}"),
    ]
    .join("; ")
}

/// static.ts `modelSource`: where the app downloads the model from when it isn't this server:
/// MODEL_URL's origin, or the downloads bucket (path-style, so narrowed to the bucket's path).
#[must_use]
pub fn model_source(models: &ModelsConfig, downloads: Option<&S3Config>) -> Option<String> {
    if let Some(url) = &models.url {
        return Url::parse(url)
            .ok()
            .map(|u| u.origin().ascii_serialization());
    }
    let downloads = downloads?;
    let origin = downloads.endpoint.origin().ascii_serialization();
    let path = downloads.endpoint.path().trim_end_matches('/');
    Some(format!(
        "{origin}{path}/{}/",
        encode_uri_component(&downloads.bucket)
    ))
}

/// JavaScript's `encodeURIComponent`.
fn encode_uri_component(text: &str) -> String {
    let mut out = String::new();
    for b in text.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// static.ts `viewerHtml`: index.html for a read-only link's page, not indexed, with a neutral
/// preview.
#[must_use]
pub fn viewer_html(index_html: &str) -> String {
    let meta = [
        "<meta name=\"robots\" content=\"noindex, nofollow\" />".to_owned(),
        format!("<meta property=\"og:title\" content=\"{VIEW_LINK_PREVIEW}\" />"),
        "<meta property=\"og:site_name\" content=\"Ensydo\" />".to_owned(),
        "<meta property=\"og:type\" content=\"website\" />".to_owned(),
        format!("<meta name=\"twitter:title\" content=\"{VIEW_LINK_PREVIEW}\" />"),
    ]
    .concat();
    index_html.replacen("</head>", &format!("{meta}</head>"), 1)
}

/// static.ts `webBuild`: SvelteKit's version (its build time) from `_app/version.json`;
/// `/api/version` reports it. `None` without a directory or a readable version.
#[must_use]
#[expect(
    clippy::disallowed_methods,
    reason = "the server is a shell: the build directory is a setting; read once at startup"
)]
pub fn web_build(dir: Option<&str>) -> Option<String> {
    let text = std::fs::read_to_string(Path::new(dir?).join("_app/version.json")).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    value.get("version")?.as_str().map(str::to_owned)
}

/// Whether a path ends in a file extension: `/\.[a-z0-9]+$/i`.
fn has_extension(path: &str) -> bool {
    path.rsplit_once('.')
        .is_some_and(|(_, ext)| !ext.is_empty() && ext.bytes().all(|b| b.is_ascii_alphanumeric()))
}

/// The path as the browser meant it: percent-decoded, `None` for bytes that aren't UTF-8.
fn decode(path: &str) -> Option<String> {
    let bytes = path.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while let Some(&b) = bytes.get(i) {
        if b == b'%' {
            let hex = path.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// The file a decoded request path names, relative to the build directory: `None` for a path
/// that could leave it (`..`, backslashes, NUL). A directory path (`/`, `/a/`) names its
/// `index.html`.
fn relative(decoded: &str, dir: bool) -> Option<PathBuf> {
    if decoded.contains(['\0', '\\']) {
        return None;
    }
    let mut rel = PathBuf::new();
    for segment in decoded.split('/') {
        match segment {
            "" | "." => {}
            ".." => return None,
            s => rel.push(s),
        }
    }
    if dir || rel.as_os_str().is_empty() {
        rel.push("index.html");
    }
    Some(rel)
}

/// A regular file inside `root`, once symbolic links are followed.
async fn inside(root: &Path, path: &Path) -> Option<(PathBuf, std::fs::Metadata)> {
    let real = tokio::fs::canonicalize(path).await.ok()?;
    if !real.starts_with(root) {
        return None;
    }
    let meta = tokio::fs::metadata(&real).await.ok()?;
    meta.is_file().then_some((real, meta))
}

/// Whether `Accept-Encoding` takes `coding` (not `;q=0`).
fn accepts(headers: &HeaderMap, coding: &str) -> bool {
    headers
        .get_all(header::ACCEPT_ENCODING)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(','))
        .any(|item| {
            let mut parts = item.split(';');
            let name = parts.next().unwrap_or("").trim();
            let refused = parts.any(|p| {
                p.trim()
                    .strip_prefix("q=")
                    .is_some_and(|q| q.trim().parse::<f32>().is_ok_and(|q| q <= 0.0))
            });
            name.eq_ignore_ascii_case(coding) && !refused
        })
}

/// serveStatic with `precompressed: true`: the file, or its `.br` / `.gz` sibling when the
/// browser accepts one, with its type, size and `Last-Modified`. `None`: no such file.
async fn serve_file(root: &Path, rel: &Path, headers: &HeaderMap, head: bool) -> Option<Response> {
    let path = root.join(rel);
    let (mut real, mut meta) = inside(root, &path).await?;
    let mut encoding = None;
    for (coding, suffix) in [("br", "br"), ("gzip", "gz")] {
        if !accepts(headers, coding) {
            continue;
        }
        let mut sibling = path.clone().into_os_string();
        sibling.push(".");
        sibling.push(suffix);
        if let Some(found) = inside(root, Path::new(&sibling)).await {
            (real, meta) = found;
            encoding = Some(coding);
            break;
        }
    }
    let file = tokio::fs::File::open(&real).await.ok()?;
    let mut res = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime_type(rel))
        .header(header::CONTENT_LENGTH, meta.len());
    if let Ok(modified) = meta.modified() {
        res = res.header(header::LAST_MODIFIED, httpdate::fmt_http_date(modified));
    }
    if let Some(coding) = encoding {
        res = res
            .header(header::CONTENT_ENCODING, coding)
            .header(header::VARY, "Accept-Encoding");
    }
    res.body(if head { Body::empty() } else { file_body(file) })
        .ok()
}

/// A file's bytes as they're read, in chunks (a model file is large).
fn file_body(file: tokio::fs::File) -> Body {
    let stream = futures_util::stream::unfold(Some(file), |file| async move {
        let mut file = file?;
        let mut buf = vec![0_u8; 64 * 1024];
        match file.read(&mut buf).await {
            Ok(0) => None,
            Ok(n) => {
                buf.truncate(n);
                Some((Ok(Bytes::from(buf)), Some(file)))
            }
            Err(e) => Some((Err(e), None)),
        }
    });
    Body::from_stream(stream)
}

/// `/models/<64 hex>.gz` of MODEL_DIR, never changing (named by its hash) and for any origin
/// (the apps load from another one); anything else under `/models/` is a plain 404.
async fn model_file(dir: &Path, name: &str, req: &Parts) -> Response {
    let hash = name.strip_suffix(".gz").unwrap_or("");
    let valid = hash.len() == 64 && hash.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    let found = if valid {
        serve_file(
            dir,
            Path::new(name),
            &HeaderMap::new(),
            req.method == Method::HEAD,
        )
        .await
    } else {
        None
    };
    let Some(mut res) = found else {
        return (StatusCode::NOT_FOUND, "Not found").into_response();
    };
    let headers = res.headers_mut();
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("public, max-age=31536000, immutable"),
    );
    res
}

/// static.ts' cache middleware: hashed build files are cached for good, everything else
/// revalidated; `Vary` for the encodings; and the 304.
fn finish(req: &Parts, mut res: Response) -> Response {
    let ok = res.status() == StatusCode::OK;
    let headers = res.headers_mut();
    if ok && req.uri.path().starts_with("/_app/immutable/") {
        headers.insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=31536000, immutable"),
        );
    } else if !headers.contains_key(header::CACHE_CONTROL) {
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    }
    // A cache in between must not hand the raw copy to everyone either.
    if ok && !headers.contains_key(header::VARY) {
        headers.insert(header::VARY, HeaderValue::from_static("Accept-Encoding"));
    }
    if not_modified(req, &res) {
        // The browser's copy is current: an empty 304 instead of the whole file again.
        let (mut parts, _) = res.into_parts();
        parts.status = StatusCode::NOT_MODIFIED;
        parts.headers.remove(header::CONTENT_LENGTH);
        return Response::from_parts(parts, Body::empty());
    }
    res
}

/// static.ts `notModified`: whether a GET for a file can be answered 304: the browser sends back
/// the `Last-Modified` it has, and it's the file's still. An exact match, not "not newer": a
/// rollback to an older image serves older files, which a browser holding the newer one must get
/// again.
fn not_modified(req: &Parts, res: &Response) -> bool {
    if res.status() != StatusCode::OK || (req.method != Method::GET && req.method != Method::HEAD) {
        return false;
    }
    let date = |headers: &HeaderMap, name: header::HeaderName| -> Option<SystemTime> {
        httpdate::parse_http_date(headers.get(name)?.to_str().ok()?).ok()
    };
    // With If-None-Match a client asks by ETag, which these files don't have (RFC 9110 13.1.3).
    if req.headers.contains_key(header::IF_NONE_MATCH) {
        return false;
    }
    match (
        date(res.headers(), header::LAST_MODIFIED),
        date(&req.headers, header::IF_MODIFIED_SINCE),
    ) {
        (Some(a), Some(b)) => a == b,
        _ => false,
    }
}

/// The `Content-Type` of a build file, as hono's `getMimeType` (text and JSON get `charset`).
fn mime_type(path: &Path) -> String {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let mime = match ext.as_str() {
        "html" | "htm" => "text/html",
        "css" => "text/css",
        "js" | "mjs" => "text/javascript",
        "json" | "map" => "application/json",
        "webmanifest" => "application/manifest+json",
        "txt" => "text/plain",
        "md" => "text/markdown",
        "csv" => "text/csv",
        "xml" => "application/xml",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "wasm" => "application/wasm",
        "pdf" => "application/pdf",
        "zip" => "application/zip",
        "gz" => "application/gzip",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        _ => "application/octet-stream",
    };
    if mime.starts_with("text/") || mime == "application/json" {
        format!("{mime}; charset=utf-8")
    } else {
        mime.to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_stay_inside_the_directory() {
        assert_eq!(relative("/", false), Some(PathBuf::from("index.html")));
        assert_eq!(relative("/a/b.js", false), Some(PathBuf::from("a/b.js")));
        assert_eq!(relative("/a/", true), Some(PathBuf::from("a/index.html")));
        for bad in ["/../etc/passwd", "/a/../../b", "/a\\b", "/a\0b", "/.."] {
            assert_eq!(relative(bad, false), None, "{bad}");
        }
        assert_eq!(decode("/%2e%2e/x").as_deref(), Some("/../x"));
        assert_eq!(decode("/a%zz"), None);
        assert_eq!(decode("/%ff"), None);
    }

    #[test]
    fn extensions() {
        assert!(has_extension("/favicon-old.png"));
        assert!(!has_extension("/share"));
        assert!(!has_extension("/a.b/c"));
        assert!(!has_extension("/a."));
    }

    #[test]
    fn accept_encoding() {
        let mut h = HeaderMap::new();
        h.insert(
            header::ACCEPT_ENCODING,
            HeaderValue::from_static("gzip, deflate, br;q=0, zstd"),
        );
        assert!(accepts(&h, "gzip"));
        assert!(!accepts(&h, "br"));
    }

    #[test]
    fn uri_components() {
        assert_eq!(encode_uri_component("downloads-test"), "downloads-test");
        assert_eq!(encode_uri_component("a b/ü"), "a%20b%2F%C3%BC");
    }
}
