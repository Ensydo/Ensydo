//! The Android releases read from a fake GitHub on this machine: releases.test.ts' cases.

#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::Body;
use axum::extract::{Request, State};
use axum::response::Response;
use ensydo_server::config::ReleasesConfig;
use ensydo_server::outbound::Client;
use ensydo_server::releases::{Platform, Releases};
use http::{StatusCode, header};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use url::Url;

/// The fake repo: its release list (`None`: the API answers 503), and what it was asked.
#[derive(Default)]
struct Repo {
    list: Mutex<Option<Value>>,
    /// Path (with query) and Authorization of each request.
    calls: Mutex<Vec<(String, Option<String>)>>,
}

type Shared = Arc<Repo>;

async fn handle(State(repo): State<Shared>, req: Request) -> Response {
    let path = req
        .uri()
        .path_and_query()
        .map(ToString::to_string)
        .unwrap_or_default();
    let auth = req
        .headers()
        .get(header::AUTHORIZATION)
        .map(|v| v.to_str().unwrap().to_owned());
    assert_eq!(
        req.headers().get(header::USER_AGENT).unwrap(),
        "node",
        "GitHub refuses requests without a user agent"
    );
    repo.calls.lock().unwrap().push((path.clone(), auth));
    let mut res = Response::new(Body::empty());
    if path.starts_with("/repos/owner/ensydo/releases?") {
        match repo.list.lock().unwrap().clone() {
            Some(list) => *res.body_mut() = Body::from(list.to_string()),
            None => *res.status_mut() = StatusCode::SERVICE_UNAVAILABLE,
        }
    } else if let Some(rest) = path.strip_prefix("/api-asset/") {
        // A private repo's asset through the API: a redirect to the file, on another origin.
        let port = req
            .headers()
            .get(header::HOST)
            .and_then(|h| h.to_str().ok())
            .and_then(|h| h.rsplit(':').next())
            .unwrap()
            .to_owned();
        *res.status_mut() = StatusCode::FOUND;
        res.headers_mut().insert(
            header::LOCATION,
            format!("http://127.0.0.1:{port}/dl/{rest}")
                .parse()
                .unwrap(),
        );
    } else if let Some(rest) = path.strip_prefix("/bounce/") {
        // To another origin, and from there back again.
        let port = req
            .headers()
            .get(header::HOST)
            .and_then(|h| h.to_str().ok())
            .and_then(|h| h.rsplit(':').next())
            .unwrap()
            .to_owned();
        let (host, next) = if req.headers()[header::HOST]
            .to_str()
            .unwrap()
            .starts_with("localhost")
        {
            ("127.0.0.1", format!("bounce/{rest}"))
        } else {
            ("localhost", format!("dl/{rest}"))
        };
        *res.status_mut() = StatusCode::FOUND;
        res.headers_mut().insert(
            header::LOCATION,
            format!("http://{host}:{port}/{next}").parse().unwrap(),
        );
    } else if path.starts_with("/empty/") {
        *res.status_mut() = StatusCode::NO_CONTENT;
    } else if path.starts_with("/dl/") {
        res.headers_mut()
            .insert(header::CONTENT_LENGTH, path.len().into());
        *res.body_mut() = Body::from(path);
    } else {
        *res.status_mut() = StatusCode::NOT_FOUND;
    }
    res
}

/// The fake repo's server, at `http://localhost:<port>`.
async fn serve(list: Option<Value>) -> (Shared, String) {
    let repo = Arc::new(Repo {
        list: Mutex::new(list),
        ..Repo::default()
    });
    let app = Router::new().fallback(handle).with_state(Arc::clone(&repo));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (repo, format!("http://localhost:{port}"))
}

fn releases(base: &str, token: Option<&str>) -> Releases {
    let config = ReleasesConfig {
        repo: Url::parse("https://github.com/owner/ensydo").unwrap(),
        token: token.map(str::to_owned),
    };
    let app = Url::parse("https://ensydo.example").unwrap();
    Releases::new(&config, app, Client::trusted().unwrap())
        .with_api(format!("{base}/repos/owner/ensydo"))
}

fn asset(base: &str, tag: &str, name: &str, size: u32) -> Value {
    json!({
        "name": name,
        "size": size,
        "browser_download_url": format!("{base}/dl/{tag}/{name}"),
        "url": format!("{base}/api-asset/{tag}/{name}"),
    })
}

/// A per-commit release `android-<n>`, with its APK and bundle.json.
fn release(base: &str, n: u32) -> Value {
    let tag = format!("android-{n}");
    json!({
        "tag_name": tag,
        "draft": false,
        "prerelease": false,
        "published_at": format!("2026-10-{}T00:00:00Z", 10 + n % 10),
        "assets": [
            asset(base, &tag, &format!("ensydo-0.5{n}.0-abcdef{n}-play.apk"), 1000 + n),
            asset(base, &tag, "bundle.json", 10),
        ],
    })
}

/// A version's release (release.yml): tag v0.<n>.0, its build in the text.
fn version_release(base: &str, n: u32, build: u32, apk: bool) -> Value {
    let tag = format!("v0.{n}.0");
    let mut assets = Vec::new();
    if apk {
        assets.push(asset(
            base,
            &tag,
            &format!("ensydo-0.{n}.0-abcdef0-play.apk"),
            2000,
        ));
    }
    assets.push(asset(base, &tag, "bundle.json", 10));
    json!({
        "tag_name": tag,
        "body": format!("ensydo 0.{n}.0, built from abcdef0.\n\n- a change\n\nensydo-build: {build}"),
        "draft": false,
        "prerelease": false,
        "published_at": "2026-10-29T13:00:00Z",
        "assets": assets,
    })
}

fn with_asset(mut release: Value, asset: Value, first: bool) -> Value {
    let assets = release["assets"].as_array_mut().unwrap();
    if first {
        assets.insert(0, asset);
    } else {
        assets.push(asset);
    }
    release
}

async fn text(res: http::Response<Body>) -> String {
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    String::from_utf8(bytes.to_vec()).unwrap()
}

/// The release list's requests the fake repo saw.
fn list_calls(repo: &Repo) -> usize {
    let calls = repo.calls.lock().unwrap();
    calls
        .iter()
        .filter(|(path, _)| path == "/repos/owner/ensydo/releases?per_page=50")
        .count()
}

#[tokio::test]
async fn version_releases_come_as_android_builds_before_a_per_commit_one() {
    let (repo, base) = serve(None).await;
    let mut dev = release(&base, 14);
    dev["prerelease"] = json!(true);
    *repo.list.lock().unwrap() = Some(json!([
        release(&base, 10),
        version_release(&base, 575, 12, true),
        release(&base, 12),
        // Its APK isn't there yet.
        version_release(&base, 576, 13, false),
        dev,
    ]));
    let r = releases(&base, None);
    let list = r.releases(None, 0).await.unwrap();
    let tags: Vec<&str> = list.iter().map(|x| x.tag_name.as_str()).collect();
    assert_eq!(tags, ["android-12", "android-10"]);
    let names: Vec<&str> = list[0].assets.iter().map(|a| a.name.as_str()).collect();
    assert_eq!(names, ["ensydo-0.575.0-abcdef0-play.apk", "bundle.json"]);
    assert_eq!(
        list[0].assets[1].browser_download_url,
        "https://ensydo.example/api/app/download/android-12/bundle.json"
    );
    let latest = serde_json::to_value(r.latest(12).await.unwrap().unwrap()).unwrap();
    assert_eq!(latest["tag"], "android-12");
    assert_eq!(latest["build"], 12);
    assert_eq!(latest["version"], "0.575.0");
    assert_eq!(latest["commit"], "abcdef0");
    // The download goes to the version's release.
    let res = r
        .download("android-12", "bundle.json")
        .await
        .unwrap()
        .unwrap();
    assert_eq!(text(res).await, "/dl/v0.575.0/bundle.json");
}

#[tokio::test]
async fn lists_android_releases_newest_first_with_assets_on_this_server() {
    let (repo, base) = serve(None).await;
    let mut draft = release(&base, 13);
    draft["draft"] = json!(true);
    *repo.list.lock().unwrap() = Some(json!([
        release(&base, 10),
        release(&base, 12),
        { "tag_name": "extension", "prerelease": true, "assets": [] },
        draft,
        release(&base, 11),
    ]));
    let list = releases(&base, None).releases(None, 0).await.unwrap();
    let tags: Vec<&str> = list.iter().map(|x| x.tag_name.as_str()).collect();
    assert_eq!(tags, ["android-12", "android-11", "android-10"]);
    assert_eq!(list[0].html_url, "https://ensydo.example/android?apk");
    assert_eq!(
        serde_json::to_value(&list[0].assets[1]).unwrap(),
        json!({
            "name": "bundle.json",
            "size": 10,
            "browser_download_url": "https://ensydo.example/api/app/download/android-12/bundle.json",
        })
    );
}

#[tokio::test]
async fn offers_the_newest_apk_the_server_runs_the_code_of() {
    let (repo, base) = serve(None).await;
    *repo.list.lock().unwrap() = Some(json!([
        release(&base, 10),
        release(&base, 11),
        release(&base, 12)
    ]));
    let r = releases(&base, None);
    let latest = serde_json::to_value(r.latest(11).await.unwrap().unwrap()).unwrap();
    assert_eq!(latest["tag"], "android-11");
    assert_eq!(latest["build"], 11);
    assert_eq!(latest["version"], "0.511.0");
    assert_eq!(latest["commit"], "abcdef11");
    assert_eq!(
        latest["apk"]["browser_download_url"],
        "https://ensydo.example/api/app/download/android-11/ensydo-0.511.0-abcdef11-play.apk"
    );
    // Unknown build, or older than every release: the newest.
    assert_eq!(r.latest(0).await.unwrap().unwrap().tag, "android-12");
    assert_eq!(r.latest(5).await.unwrap().unwrap().tag, "android-12");
}

#[tokio::test]
async fn downloads_only_assets_the_list_names() {
    let (repo, base) = serve(None).await;
    *repo.list.lock().unwrap() = Some(json!([release(&base, 10)]));
    let r = releases(&base, None);
    let res = r
        .download("android-10", "bundle.json")
        .await
        .unwrap()
        .unwrap();
    assert_eq!(res.headers()[header::CONTENT_TYPE], "application/json");
    assert_eq!(
        res.headers()[header::CONTENT_DISPOSITION],
        "attachment; filename=\"bundle.json\""
    );
    assert_eq!(
        res.headers()[header::CACHE_CONTROL],
        "public, max-age=86400, immutable"
    );
    assert_eq!(text(res).await, "/dl/android-10/bundle.json");
    assert!(
        r.download("android-10", "../../other/repo")
            .await
            .unwrap()
            .is_none()
    );
    assert!(
        r.download("android-9", "bundle.json")
            .await
            .unwrap()
            .is_none()
    );
    // No token: nothing sent, and the file from its link.
    assert!(
        repo.calls
            .lock()
            .unwrap()
            .iter()
            .all(|(_, auth)| auth.is_none())
    );
}

#[tokio::test]
async fn a_private_repo_s_files_come_through_the_api_and_the_token_stays_on_its_origin() {
    let (repo, base) = serve(None).await;
    *repo.list.lock().unwrap() = Some(json!([release(&base, 10)]));
    let r = releases(&base, Some("secret"));
    let res = r
        .download("android-10", "bundle.json")
        .await
        .unwrap()
        .unwrap();
    assert_eq!(text(res).await, "/dl/android-10/bundle.json");
    let calls = repo.calls.lock().unwrap().clone();
    assert_eq!(
        calls,
        [
            (
                "/repos/owner/ensydo/releases?per_page=50".to_owned(),
                Some("token secret".to_owned())
            ),
            (
                "/api-asset/android-10/bundle.json".to_owned(),
                Some("token secret".to_owned())
            ),
            // The redirect led to 127.0.0.1, another origin than localhost.
            ("/dl/android-10/bundle.json".to_owned(), None),
        ]
    );
}

#[tokio::test]
async fn reads_the_list_once_and_serves_the_old_one_when_the_repo_is_down() {
    let (repo, base) = serve(None).await;
    *repo.list.lock().unwrap() = Some(json!([release(&base, 10)]));
    let r = releases(&base, Some("t"));
    let (a, b) = tokio::join!(r.releases(None, 0), r.releases(None, 0));
    assert_eq!(a.unwrap(), b.unwrap());
    r.releases(None, 0).await.unwrap();
    assert_eq!(list_calls(&repo), 1);
    // Without an old list, a failure is an error.
    *repo.list.lock().unwrap() = None;
    let err = releases(&base, None).releases(None, 0).await.unwrap_err();
    assert!(err.contains("503"), "{err}");
    // A list that isn't one.
    *repo.list.lock().unwrap() = Some(json!({ "message": "Bad credentials" }));
    assert!(releases(&base, None).releases(None, 0).await.is_err());
}

#[tokio::test]
async fn offers_the_newest_desktop_apps_the_server_runs_the_code_of() {
    let (repo, base) = serve(None).await;
    let desktop = |n: u32, build: u32, linux: bool, windows: bool| {
        let tag = format!("v0.{n}.0");
        let mut r = version_release(&base, n, build, true);
        if linux {
            let name = format!("ensydo-0.{n}.0-x86_64.flatpak");
            r = with_asset(r, asset(&base, &tag, &name, 5000 + n), false);
        }
        if windows {
            let name = format!("ensydo-0.{n}.0-x64-setup.exe");
            r = with_asset(r, asset(&base, &tag, &name, 5000 + n), false);
        }
        r
    };
    // v0.13.0 got its Flatpak but not its installer yet; v0.14.0 is newer than the server.
    *repo.list.lock().unwrap() = Some(json!([
        desktop(14, 14, true, true),
        desktop(13, 13, true, false),
        desktop(12, 12, true, true),
        version_release(&base, 11, 11, true),
    ]));
    let r = releases(&base, None);
    assert_eq!(
        serde_json::to_value(r.file(Platform::Linux, 13).await.unwrap()).unwrap(),
        json!({
            "tag": "android-13",
            "version": "0.13.0",
            "file": {
                "name": "ensydo-0.13.0-x86_64.flatpak",
                "size": 5013,
                "browser_download_url":
                    "https://ensydo.example/api/app/download/android-13/ensydo-0.13.0-x86_64.flatpak",
            },
            "published": "2026-10-29T13:00:00Z",
        })
    );
    let version = |f: Option<ensydo_server::releases::PlatformFile>| f.unwrap().version.unwrap();
    assert_eq!(
        version(r.file(Platform::Windows, 13).await.unwrap()),
        "0.12.0"
    );
    assert_eq!(
        version(r.file(Platform::Windows, 0).await.unwrap()),
        "0.14.0"
    );
    let exe = r
        .download("android-12", "ensydo-0.12.0-x64-setup.exe")
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        exe.headers()[header::CONTENT_TYPE],
        "application/vnd.microsoft.portable-executable"
    );
    assert_eq!(
        exe.headers()[header::CONTENT_DISPOSITION],
        "attachment; filename=\"ensydo-0.12.0-x64-setup.exe\""
    );

    *repo.list.lock().unwrap() = Some(json!([version_release(&base, 11, 11, true)]));
    let none = releases(&base, None);
    assert!(none.file(Platform::Linux, 0).await.unwrap().is_none());
    assert!(none.file(Platform::Windows, 0).await.unwrap().is_none());
}

#[tokio::test]
async fn offers_the_watch_app_of_the_newest_release_with_one_never_as_the_phone_apk() {
    let (repo, base) = serve(None).await;
    let wear = |n: u32| {
        let name = format!("ensydo-0.{n}.0-abcdef0-wear.apk");
        asset(&base, &format!("v0.{n}.0"), &name, 300 + n)
    };
    // The watch APK sorts before the phone's in a release: the phone must still get its own.
    let with_wear = |n: u32| with_asset(version_release(&base, n, n, true), wear(n), true);
    // v0.13.0 didn't change the watch app; v0.14.0 is newer than the server.
    *repo.list.lock().unwrap() = Some(json!([
        with_wear(14),
        version_release(&base, 13, 13, true),
        with_wear(12),
        version_release(&base, 11, 11, true),
    ]));
    let r = releases(&base, None);
    let latest = r.latest(13).await.unwrap().unwrap();
    assert_eq!(latest.tag, "android-13");
    assert_eq!(latest.version.as_deref(), Some("0.13.0"));
    assert_eq!(latest.apk.name, "ensydo-0.13.0-abcdef0-play.apk");
    assert_eq!(
        r.latest(14).await.unwrap().unwrap().apk.name,
        "ensydo-0.14.0-abcdef0-play.apk"
    );
    assert_eq!(
        serde_json::to_value(r.file(Platform::Wear, 13).await.unwrap()).unwrap(),
        json!({
            "tag": "android-12",
            "version": "0.12.0",
            "file": {
                "name": "ensydo-0.12.0-abcdef0-wear.apk",
                "size": 312,
                "browser_download_url":
                    "https://ensydo.example/api/app/download/android-12/ensydo-0.12.0-abcdef0-wear.apk",
            },
            "published": "2026-10-29T13:00:00Z",
        })
    );
    let wear_apk = r
        .download("android-12", "ensydo-0.12.0-abcdef0-wear.apk")
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        wear_apk.headers()[header::CONTENT_TYPE],
        "application/vnd.android.package-archive"
    );

    // A release with only a watch APK (its phone build failed) isn't offered to phones.
    let only_wear = with_asset(version_release(&base, 15, 15, false), wear(15), false);
    *repo.list.lock().unwrap() = Some(json!([only_wear, with_wear(14)]));
    let r2 = releases(&base, None);
    assert_eq!(r2.latest(0).await.unwrap().unwrap().tag, "android-14");
}

#[tokio::test]
async fn a_failed_read_is_shared_by_who_asked_meanwhile() {
    let (repo, base) = serve(None).await;
    let r = releases(&base, None);
    // `/app/latest` asks four times at once: one read, one failure for all.
    let (a, b, c, d) = tokio::join!(
        r.latest(0),
        r.file(Platform::Linux, 0),
        r.file(Platform::Windows, 0),
        r.file(Platform::Wear, 0),
    );
    assert!(a.is_err() && b.is_err() && c.is_err() && d.is_err());
    assert_eq!(list_calls(&repo), 1);
    // Failures aren't kept: the next request reads again.
    *repo.list.lock().unwrap() = Some(json!([release(&base, 10)]));
    assert_eq!(r.latest(0).await.unwrap().unwrap().tag, "android-10");
    assert_eq!(list_calls(&repo), 2);
}

#[tokio::test]
async fn the_token_stays_behind_once_a_redirect_left_its_origin() {
    let (repo, base) = serve(None).await;
    let mut r10 = release(&base, 10);
    r10["assets"][1]["url"] = json!(format!("{base}/bounce/android-10/bundle.json"));
    *repo.list.lock().unwrap() = Some(json!([r10]));
    let r = releases(&base, Some("secret"));
    let res = r
        .download("android-10", "bundle.json")
        .await
        .unwrap()
        .unwrap();
    assert_eq!(text(res).await, "/dl/android-10/bundle.json");
    let calls = repo.calls.lock().unwrap().clone();
    let tail: Vec<_> = calls.iter().skip(1).cloned().collect();
    assert_eq!(
        tail,
        [
            (
                "/bounce/android-10/bundle.json".to_owned(),
                Some("token secret".to_owned())
            ),
            // 127.0.0.1, then back on localhost: no token either time.
            ("/bounce/android-10/bundle.json".to_owned(), None),
            ("/dl/android-10/bundle.json".to_owned(), None),
        ]
    );
}

#[tokio::test]
async fn a_file_without_a_body_is_no_download() {
    let (repo, base) = serve(None).await;
    let mut r10 = release(&base, 10);
    r10["assets"][1]["browser_download_url"] = json!(format!("{base}/empty/bundle.json"));
    *repo.list.lock().unwrap() = Some(json!([r10]));
    let err = releases(&base, None)
        .download("android-10", "bundle.json")
        .await
        .unwrap_err();
    assert!(err.contains("204"), "{err}");
}

#[tokio::test]
async fn null_releases_or_assets_fail_the_list_as_in_ts() {
    let (repo, base) = serve(None).await;
    for list in [
        json!([null, release(&base, 10)]),
        json!([{ "tag_name": "android-6", "assets": [null] }]),
    ] {
        *repo.list.lock().unwrap() = Some(list.clone());
        assert!(
            releases(&base, None).releases(None, 0).await.is_err(),
            "{list}"
        );
    }
    // Other things that aren't releases are skipped.
    *repo.list.lock().unwrap() = Some(json!([5, "x", { "tag_name": "android-6", "assets": [7] }]));
    let list = releases(&base, None).releases(None, 0).await.unwrap();
    assert_eq!(list.len(), 1);
    assert!(list[0].assets.is_empty());
}

#[tokio::test]
async fn sizes_are_written_as_json_stringify_writes_them() {
    let (repo, base) = serve(None).await;
    let mut r10 = release(&base, 10);
    r10["assets"][0]["size"] = json!(1e16);
    r10["assets"][1]["size"] = json!("12.5");
    *repo.list.lock().unwrap() = Some(json!([r10]));
    let list = releases(&base, None).releases(None, 0).await.unwrap();
    let text = serde_json::to_string(&list[0].assets).unwrap();
    assert!(text.contains(r#""size":10000000000000000,"#), "{text}");
    assert!(text.contains(r#""size":12.5,"#), "{text}");
}
