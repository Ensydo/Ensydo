//! The Android app's releases through this server (releases.rs): routes/releases.ts. The list
//! the app's updater reads, their assets, and the newest APK, desktop apps and watch app for the
//! download pages. 404 when the instance has no release repo (`ANDROID_RELEASES=off`), 502 when
//! the repo can't be read.

use std::sync::Arc;

use axum::Json;
use axum::extract::{OriginalUri, State};
use axum::response::{IntoResponse, Response};
use http::{HeaderMap, HeaderValue, StatusCode, Uri, header};
use serde::Serialize;
use serde_json::json;

use super::params::hono_param;
use crate::http::{Api, AppRef, BuildError};
use crate::outbound::Client;
use crate::releases::{LatestApp, Platform, PlatformFile, Releases, android_api};

fn off() -> Response {
    (StatusCode::NOT_FOUND, Json(json!({ "error": "not_found" }))).into_response()
}

/// static.ts' `app.all('/api/*', …)`: what the image answers for an API path no route has.
fn no_api_route() -> Response {
    (
        StatusCode::NOT_FOUND,
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({ "error": "not_found" })),
    )
        .into_response()
}

fn failed(err: &str) -> Response {
    tracing::warn!("android releases: {err}");
    (
        StatusCode::BAD_GATEWAY,
        Json(json!({ "error": "unavailable" })),
    )
        .into_response()
}

fn cached(mut res: Response, value: &'static str) -> Response {
    res.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static(value));
    res
}

/// `c.redirect(url, 302)`, not to be cached.
fn redirect(url: &str) -> Response {
    match HeaderValue::from_str(url) {
        Ok(location) => {
            let mut res = StatusCode::FOUND.into_response();
            res.headers_mut().insert(header::LOCATION, location);
            cached(res, "no-cache")
        }
        Err(_) => failed("a link no header takes"),
    }
}

/// `{ ...latest, linux, windows, wear }`
#[derive(Serialize)]
struct Latest {
    #[serde(flatten)]
    latest: LatestApp,
    linux: Option<PlatformFile>,
    windows: Option<PlatformFile>,
    wear: Option<PlatformFile>,
}

/// `user_agent`: a phone whose Android is too old for the app isn't offered it (`android_api`).
async fn list(r: &Releases, build: u64, user_agent: Option<&HeaderValue>) -> Response {
    let api = user_agent
        .and_then(|ua| ua.to_str().ok())
        .and_then(android_api);
    match r.releases(api, build).await {
        Ok(list) => {
            let mut res = cached(Json(list).into_response(), "public, max-age=60");
            res.headers_mut()
                .insert(header::VARY, HeaderValue::from_static("user-agent"));
            res
        }
        Err(err) => failed(&err),
    }
}

async fn latest(r: &Releases, build: u64) -> Response {
    let (latest, linux, windows, wear) = tokio::join!(
        r.latest(build),
        r.file(Platform::Linux, build),
        r.file(Platform::Windows, build),
        r.file(Platform::Wear, build),
    );
    match (latest, linux, windows, wear) {
        (Ok(None), Ok(_), Ok(_), Ok(_)) => off(),
        (Ok(Some(latest)), Ok(linux), Ok(windows), Ok(wear)) => cached(
            Json(Latest {
                latest,
                linux,
                windows,
                wear,
            })
            .into_response(),
            "public, max-age=60",
        ),
        (Err(err), ..) | (_, Err(err), ..) | (_, _, Err(err), _) | (.., Err(err)) => failed(&err),
    }
}

async fn latest_apk(r: &Releases, build: u64) -> Response {
    match r.latest(build).await {
        Ok(None) => off(),
        Ok(Some(latest)) => redirect(&latest.apk.browser_download_url),
        Err(err) => failed(&err),
    }
}

async fn latest_file(r: &Releases, platform: Platform, build: u64) -> Response {
    match r.file(platform, build).await {
        Ok(None) => off(),
        Ok(Some(file)) => redirect(&file.file.browser_download_url),
        Err(err) => failed(&err),
    }
}

async fn download(r: &Releases, tag: &str, name: &str) -> Response {
    match r.download(tag, name).await {
        Ok(Some(res)) => res,
        Ok(None) => off(),
        Err(err) => failed(&err),
    }
}

/// The release repo as the routes have it.
enum Repo {
    /// `ANDROID_RELEASES=off`: every route 404.
    Off,
    /// A repo without a client to read it with (no CA certificates): every route 502.
    NoClient,
    /// Its releases.
    On(Arc<Releases>),
}

impl Repo {
    /// What `f` answers with the repo's releases, or the routes' answer without them.
    async fn with<F: Future<Output = Response>>(
        &self,
        f: impl FnOnce(Arc<Releases>) -> F,
    ) -> Response {
        match self {
            Self::Off => off(),
            Self::NoClient => failed("no client"),
            Self::On(r) => f(Arc::clone(r)).await,
        }
    }
}

/// The last `N` segments of the path as Hono's parameters (`hono_param`): axum's `Path` would
/// refuse one that doesn't decode.
fn last_params<const N: usize>(uri: &Uri) -> [String; N] {
    let mut segments = uri.path().rsplit('/');
    let mut out: [String; N] = std::array::from_fn(|_| String::new());
    for slot in out.iter_mut().rev() {
        *slot = hono_param(segments.next().unwrap_or_default());
    }
    out
}

/// The release routes.
pub(super) fn add(api: Api, state: &AppRef) -> Result<Api, BuildError> {
    let repo = match &state.config.android_releases {
        None => Repo::Off,
        Some(config) => match Client::trusted() {
            Ok(client) => Repo::On(Arc::new(Releases::new(
                config,
                state.config.app_url.clone(),
                client,
            ))),
            Err(err) => {
                tracing::warn!(error = %err, "android releases: no client");
                Repo::NoClient
            }
        },
    };
    routes(api, Arc::new(repo))
}

fn routes(api: Api, repo: Arc<Repo>) -> Result<Api, BuildError> {
    let (r1, r2, r3, r4, r5) = (
        Arc::clone(&repo),
        Arc::clone(&repo),
        Arc::clone(&repo),
        Arc::clone(&repo),
        repo,
    );
    api.route(
        "GET /api/app/releases",
        move |State(state): State<AppRef>, headers: HeaderMap| async move {
            r1.with(|r| async move { list(&r, state.build, headers.get(header::USER_AGENT)).await })
                .await
        },
    )?
    .route(
        "GET /api/app/latest",
        move |State(state): State<AppRef>| async move {
            r2.with(|r| async move { latest(&r, state.build).await })
                .await
        },
    )?
    .route(
        "GET /api/app/latest.apk",
        move |State(state): State<AppRef>| async move {
            r3.with(|r| async move { latest_apk(&r, state.build).await })
                .await
        },
    )?
    .route(
        "GET /api/app/latest/:platform{linux|windows|wear}",
        move |State(state): State<AppRef>, OriginalUri(uri): OriginalUri| async move {
            // Hono's pattern `{linux|windows|wear}`: any other name is no route at all, which the
            // served app answers with its catch-all for `/api/*` (static.ts).
            let [platform] = last_params(&uri);
            let Some(platform) = Platform::parse(&platform) else {
                return no_api_route();
            };
            r4.with(|r| async move { latest_file(&r, platform, state.build).await })
                .await
        },
    )?
    .route(
        "GET /api/app/download/:tag/:name",
        move |OriginalUri(uri): OriginalUri| async move {
            let [tag, name] = last_params(&uri);
            r5.with(|r| async move { download(&r, &tag, &name).await })
                .await
        },
    )
}

#[cfg(test)]
mod tests {
    use axum::Router;
    use axum::body::to_bytes;
    use serde_json::{Value, json};
    use url::Url;

    use super::*;
    use crate::config::ReleasesConfig;

    /// A fake repo's API at `http://127.0.0.1:<port>/api`: `list`, or 503 when `None`.
    async fn repo(list: Option<Value>) -> Releases {
        let app = Router::new().fallback(move || {
            let list = list.clone();
            async move {
                match list {
                    Some(list) => Json(list).into_response(),
                    None => StatusCode::SERVICE_UNAVAILABLE.into_response(),
                }
            }
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let config = ReleasesConfig {
            repo: Url::parse("https://github.com/owner/ensydo").unwrap(),
            token: None,
        };
        let app_url = Url::parse("https://ensydo.example").unwrap();
        Releases::new(&config, app_url, Client::trusted().unwrap())
            .with_api(format!("http://127.0.0.1:{port}/api"))
    }

    fn release(n: u32, names: &[String]) -> Value {
        let assets: Vec<Value> = names
            .iter()
            .map(|name| json!({ "name": name, "size": 1, "browser_download_url": format!("https://files.test/{name}") }))
            .collect();
        json!({ "tag_name": format!("android-{n}"), "published_at": "2026-10-29T13:00:00Z", "assets": assets })
    }

    fn apk(n: u32) -> String {
        format!("ensydo-0.{n}.0-abcdef0-play.apk")
    }

    async fn body(res: Response) -> Value {
        serde_json::from_slice(&to_bytes(res.into_body(), 1 << 20).await.unwrap()).unwrap()
    }

    fn header(res: &Response, name: header::HeaderName) -> &str {
        res.headers()[name].to_str().unwrap()
    }

    #[tokio::test]
    async fn the_routes_answer_lists_latest_and_stable_links() {
        let flatpak = "ensydo-0.11.0-x86_64.flatpak".to_owned();
        let r = repo(Some(json!([
            release(12, &[apk(12)]),
            release(11, &[apk(11), flatpak]),
            release(10, &[apk(10)]),
        ])))
        .await;

        let res = list(&r, 0, None).await;
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(header(&res, header::CACHE_CONTROL), "public, max-age=60");
        assert_eq!(header(&res, header::VARY), "user-agent");
        assert_eq!(body(res).await.as_array().unwrap().len(), 3);

        let res = latest(&r, 11).await;
        assert_eq!(header(&res, header::CACHE_CONTROL), "public, max-age=60");
        let json = body(res).await;
        assert_eq!(json["tag"], "android-11");
        assert_eq!(json["linux"]["version"], "0.11.0");
        assert_eq!(json["windows"], Value::Null);
        assert_eq!(json["wear"], Value::Null);
        let keys: Vec<&String> = json.as_object().unwrap().keys().collect();
        assert_eq!(
            keys,
            [
                "tag",
                "build",
                "version",
                "commit",
                "apk",
                "published",
                "linux",
                "windows",
                "wear"
            ]
        );

        let res = latest_apk(&r, 11).await;
        assert_eq!(res.status(), StatusCode::FOUND);
        assert_eq!(header(&res, header::CACHE_CONTROL), "no-cache");
        assert_eq!(
            header(&res, header::LOCATION),
            "https://ensydo.example/api/app/download/android-11/ensydo-0.11.0-abcdef0-play.apk"
        );
        let res = latest_file(&r, Platform::Linux, 0).await;
        assert_eq!(res.status(), StatusCode::FOUND);
        assert_eq!(
            header(&res, header::LOCATION),
            "https://ensydo.example/api/app/download/android-11/ensydo-0.11.0-x86_64.flatpak"
        );
        let res = latest_file(&r, Platform::Windows, 0).await;
        assert_eq!(res.status(), StatusCode::NOT_FOUND);
        assert_eq!(body(res).await, json!({ "error": "not_found" }));
        let res = download(&r, "android-10", "nope.apk").await;
        assert_eq!(res.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn a_phone_too_old_for_the_app_isnt_offered_it() {
        let mut native = release(12, &[apk(12)]);
        native["body"] = json!("ensydo-android: 26\nensydo-build: 12");
        let r = repo(Some(json!([
            native,
            release(11, &[apk(11)]),
            release(10, &[apk(10)])
        ])))
        .await;
        let offered = async |build: u64, ua: Option<&str>| -> Vec<Value> {
            let ua = ua.map(|ua| HeaderValue::from_str(ua).unwrap());
            let list = body(list(&r, build, ua.as_ref()).await).await;
            let tags = list.as_array().unwrap().iter();
            tags.map(|x| x["tag_name"].clone()).collect()
        };
        let dalvik = |v: &str| format!("Dalvik/2.1.0 (Linux; U; Android {v}; Pixel Build/X)");
        let all = ["android-12", "android-11", "android-10"];
        for version in ["8.0.0", "8.1.0", "9", "12", "16", "17", "Baklava"] {
            assert_eq!(offered(12, Some(&dalvik(version))).await, all, "{version}");
        }
        assert_eq!(offered(12, None).await, all);
        assert_eq!(offered(12, Some("Ensydo")).await, all);
        // The page would give it build 12.
        for version in ["7.0", "7.1.2"] {
            assert!(offered(12, Some(&dalvik(version))).await.is_empty());
        }
        // A server that still runs 11 has 11 on its page.
        assert_eq!(offered(11, Some(&dalvik("7.0"))).await, all[1..]);
    }

    #[tokio::test]
    async fn no_repo_is_404_and_a_repo_that_cant_be_read_502() {
        let down = repo(None).await;
        for res in [
            latest(&down, 0).await,
            list(&down, 0, None).await,
            latest_apk(&down, 0).await,
        ] {
            assert_eq!(res.status(), StatusCode::BAD_GATEWAY);
            assert_eq!(body(res).await, json!({ "error": "unavailable" }));
        }
        let res = Repo::Off
            .with(|r| async move { list(&r, 0, None).await })
            .await;
        assert_eq!(res.status(), StatusCode::NOT_FOUND);
        assert_eq!(body(res).await, json!({ "error": "not_found" }));
        let res = Repo::NoClient
            .with(|r| async move { list(&r, 0, None).await })
            .await;
        assert_eq!(res.status(), StatusCode::BAD_GATEWAY);
        // A repo with no APK yet: 404.
        let empty = repo(Some(json!([]))).await;
        assert_eq!(latest(&empty, 0).await.status(), StatusCode::NOT_FOUND);
        assert_eq!(latest_apk(&empty, 0).await.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn an_api_path_without_a_route_is_the_served_app_s_404() {
        let res = no_api_route();
        assert_eq!(res.status(), StatusCode::NOT_FOUND);
        assert_eq!(res.headers()[header::CACHE_CONTROL], "no-store");
        assert_eq!(body(res).await, json!({ "error": "not_found" }));
    }

    #[test]
    fn parameters_come_from_the_raw_path() {
        let uri: Uri = "/api/app/download/android-5/%FF.apk".parse().unwrap();
        assert_eq!(last_params::<2>(&uri), ["android-5", "%FF.apk"]);
        let uri: Uri = "/api/app/latest/%6Cinux".parse().unwrap();
        assert_eq!(last_params::<1>(&uri), ["linux"]);
    }
}
