//! The web app on the API's origin (`static_files.rs`, `Api::into_router_with`). No database is
//! needed: the pool never connects, and only routes that don't read it are asked.

#![expect(
    clippy::unwrap_used,
    clippy::disallowed_methods,
    reason = "tests: the helpers outside #[test] fns may panic, and write their files"
)]

use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use ensydo_server::config::{Env, load_config};
use ensydo_server::http::AppState;
use ensydo_server::static_files::{
    AI_ORIGINS, StaticFiles, content_security_policy, model_source, web_build,
};
use ensydo_server::{db, routes};
use http::{Request, Response, StatusCode};
use http_body_util::BodyExt;
use sha2::{Digest, Sha256};
use tower::ServiceExt;

const DATA_KEY: &str = "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=";

fn temp_dir() -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "ensydo-static-{}",
        ensydo_server::auth::new_token()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn write(path: impl AsRef<Path>, bytes: impl AsRef<[u8]>) {
    let path = path.as_ref();
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, bytes).unwrap();
}

async fn app_with(dir: &Path, extra: &[(&str, &str)]) -> Router {
    let mut env: Env = [
        (
            "DATABASE_URL",
            "postgres://ensydo:none@127.0.0.1:1/none".to_owned(),
        ),
        ("ENSYDO_APP_URL", "http://app.test".to_owned()),
        ("ENSYDO_DATA_KEY", DATA_KEY.to_owned()),
        ("ENSYDO_STATIC_DIR", dir.to_str().unwrap().to_owned()),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_owned(), v))
    .collect();
    for (k, v) in extra {
        env.insert((*k).to_owned(), (*v).to_owned());
    }
    let config = load_config(&env, &|_| Err(std::io::ErrorKind::NotFound.into())).unwrap();
    let pool = db::connect(&format!("{}?max=1", config.database_url)).unwrap();
    let https = config.app_url.scheme() == "https";
    let files = StaticFiles::new(
        config.static_dir.as_deref().unwrap(),
        https,
        &config.models,
        config.downloads.as_ref(),
    )
    .await
    .unwrap();
    let state = Arc::new(AppState::new(config, pool, "test".into(), 7).unwrap());
    routes::api(state)
        .unwrap()
        .into_router_with(Some(Arc::new(files)))
}

async fn app(dir: &Path) -> Router {
    app_with(dir, &[]).await
}

async fn get(app: &Router, path: &str, headers: &[(&str, &str)]) -> Response<Body> {
    send(app, "GET", path, headers).await
}

async fn send(app: &Router, method: &str, path: &str, headers: &[(&str, &str)]) -> Response<Body> {
    let mut req = Request::builder()
        .method(method)
        .uri(path)
        .header("host", "localhost");
    for (k, v) in headers {
        req = req.header(*k, *v);
    }
    app.clone()
        .oneshot(req.body(Body::empty()).unwrap())
        .await
        .unwrap()
}

fn h<'a>(res: &'a Response<Body>, name: &str) -> Option<&'a str> {
    res.headers().get(name).and_then(|v| v.to_str().ok())
}

async fn bytes(res: Response<Body>) -> Vec<u8> {
    res.into_body().collect().await.unwrap().to_bytes().to_vec()
}

async fn text(res: Response<Body>) -> String {
    String::from_utf8(bytes(res).await).unwrap()
}

fn site() -> PathBuf {
    let dir = temp_dir();
    write(
        dir.join("index.html"),
        "<!doctype html><script>boot()</script>app",
    );
    write(dir.join("_app/immutable/a.js"), "export {}");
    dir
}

#[tokio::test]
async fn caches_existing_immutable_files_for_good() {
    let app = app(&site()).await;
    let res = get(&app, "/_app/immutable/a.js", &[]).await;
    assert_eq!(res.status(), StatusCode::OK);
    assert!(h(&res, "cache-control").unwrap().contains("immutable"));
    assert_eq!(
        h(&res, "cache-control"),
        Some("public, max-age=31536000, immutable")
    );
}

#[tokio::test]
async fn answers_missing_files_with_an_uncached_404_not_the_apps_html() {
    let app = app(&site()).await;
    let res = get(&app, "/_app/immutable/old-version.js", &[]).await;
    assert_eq!(res.status(), StatusCode::NOT_FOUND);
    assert_eq!(h(&res, "cache-control"), Some("no-store"));
    assert_eq!(
        get(&app, "/favicon-old.png", &[]).await.status(),
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn serves_the_app_for_client_side_routes_revalidated_each_time() {
    let app = app(&site()).await;
    for path in ["/", "/share"] {
        let res = get(&app, path, &[]).await;
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(h(&res, "cache-control"), Some("no-cache"));
        assert!(text(res).await.contains("app"));
    }
    let nope = get(&app, "/api/nope", &[]).await;
    assert_eq!(nope.status(), StatusCode::NOT_FOUND);
    assert_eq!(h(&nope, "cache-control"), Some("no-store"));
    assert_eq!(text(nope).await, r#"{"error":"not_found"}"#);
}

#[tokio::test]
async fn keeps_a_lists_read_only_link_out_of_search_engines() {
    let dir = temp_dir();
    write(
        dir.join("index.html"),
        "<html><head><title>Ensydo</title></head>app</html>",
    );
    let app = app(&dir).await;
    for prefix in ["/s/", "/v/"] {
        let res = get(
            &app,
            &format!("{prefix}abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG"),
            &[],
        )
        .await;
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(h(&res, "x-robots-tag"), Some("noindex, nofollow"));
        assert_eq!(h(&res, "cache-control"), Some("no-cache"));
        assert!(
            h(&res, "content-security-policy")
                .unwrap()
                .contains("frame-ancestors 'none'")
        );
        let html = text(res).await;
        assert!(html.contains("<meta name=\"robots\" content=\"noindex, nofollow\" />"));
        assert!(
            html.contains("<meta property=\"og:title\" content=\"A list shared on Ensydo\" />")
        );
        assert!(html.contains("app"));
    }
}

#[tokio::test]
async fn sends_security_headers_and_a_csp_that_allows_only_our_scripts() {
    let app = app(&site()).await;
    let page = get(&app, "/", &[]).await;
    assert_eq!(h(&page, "x-content-type-options"), Some("nosniff"));
    assert_eq!(h(&page, "referrer-policy"), Some("no-referrer"));
    let csp = h(&page, "content-security-policy").unwrap().to_owned();
    let hash = <base64ct::Base64 as base64ct::Encoding>::encode_string(&Sha256::digest(b"boot()"));
    assert!(csp.contains(&format!(
        "script-src 'self' 'wasm-unsafe-eval' 'sha256-{hash}'"
    )));
    assert!(csp.contains("frame-ancestors 'none'"));
    assert!(csp.contains("form-action 'self'"));
    let ai = AI_ORIGINS.join(" ");
    assert!(csp.contains(&format!(
        "connect-src 'self' https://api.todoist.com https://app.ensydo.com {ai};"
    )));
    assert!(AI_ORIGINS.iter().all(|o| o.starts_with("https://api.")
        || o.contains("localhost")
        || o.contains("127.0.0.1")));
    let api = get(&app, "/api/assetlinks.json", &[]).await;
    assert_eq!(h(&api, "x-content-type-options"), Some("nosniff"));
    assert_eq!(h(&api, "x-frame-options"), Some("DENY"));
    assert!(api.headers().get("content-security-policy").is_none());
}

#[tokio::test]
async fn tells_browsers_to_keep_to_https_only_when_the_app_is() {
    let dir = site();
    let secure = app_with(&dir, &[("ENSYDO_APP_URL", "https://app.test")]).await;
    for path in ["/", "/api/assetlinks.json", "/_app/immutable/a.js"] {
        let res = send(&secure, "GET", path, &[("host", "app.test")]).await;
        assert_eq!(
            h(&res, "strict-transport-security"),
            Some("max-age=31536000"),
            "{path}"
        );
    }
    let plain = app(&dir).await;
    assert!(
        get(&plain, "/", &[])
            .await
            .headers()
            .get("strict-transport-security")
            .is_none()
    );
}

#[tokio::test]
async fn lets_only_this_origin_frame_the_motion_lab_stage() {
    let app = app(&site()).await;
    let stage = get(&app, "/?motion-stage", &[]).await;
    assert!(
        h(&stage, "content-security-policy")
            .unwrap()
            .contains("frame-ancestors 'self'")
    );
    assert_eq!(h(&stage, "x-frame-options"), Some("SAMEORIGIN"));
    for path in ["/", "/l/abc?motion-stage", "/?other"] {
        let res = get(&app, path, &[]).await;
        assert!(
            h(&res, "content-security-policy")
                .unwrap()
                .contains("frame-ancestors 'none'")
        );
        assert_eq!(h(&res, "x-frame-options"), Some("DENY"), "{path}");
    }
}

#[tokio::test]
async fn answers_the_well_known_asset_links_as_the_api_does() {
    let app = app_with(&site(), &[("ENSYDO_ANDROID_CERT_SHA256", "AA:BB:CC")]).await;
    let api = get(&app, "/api/assetlinks.json", &[]).await;
    let well_known = get(&app, "/.well-known/assetlinks.json", &[]).await;
    assert_eq!(well_known.status(), StatusCode::OK);
    assert_eq!(h(&well_known, "content-type"), Some("application/json"));
    let well_known = bytes(well_known).await;
    assert!(String::from_utf8_lossy(&well_known).contains("AA:BB:CC"));
    assert_eq!(well_known, bytes(api).await);
}

#[tokio::test]
async fn names_both_android_apps_with_the_native_one_for_passkeys_only() {
    let statements = |body: &[u8]| -> Vec<(String, Vec<String>, Vec<String>)> {
        let v: serde_json::Value = serde_json::from_slice(body).unwrap();
        v.as_array()
            .unwrap()
            .iter()
            .map(|s| {
                let strings = |v: &serde_json::Value| -> Vec<String> {
                    v.as_array()
                        .unwrap()
                        .iter()
                        .map(|x| x.as_str().unwrap().to_owned())
                        .collect()
                };
                (
                    s["target"]["package_name"].as_str().unwrap().to_owned(),
                    strings(&s["relation"]),
                    strings(&s["target"]["sha256_cert_fingerprints"]),
                )
            })
            .collect()
    };
    let login = "delegate_permission/common.get_login_creds".to_owned();
    let links = "delegate_permission/common.handle_all_urls".to_owned();

    // The default: the release keys, for both apps.
    let app = app(&site()).await;
    let got = statements(&bytes(get(&app, "/.well-known/assetlinks.json", &[]).await).await);
    let defaults = vec![
        ensydo_server::config::RELEASE_CERT_SHA256.to_owned(),
        ensydo_server::config::OLD_RELEASE_CERT_SHA256.to_owned(),
    ];
    assert_eq!(
        got,
        vec![
            (
                "com.ensydo.app".to_owned(),
                vec![login.clone(), links],
                defaults.clone()
            ),
            (
                "com.ensydo.nativeapp".to_owned(),
                vec![login.clone()],
                defaults
            ),
        ]
    );

    // ENSYDO_ANDROID_CERT_SHA256 replaces the keys of both.
    let app = app_with(&site(), &[("ENSYDO_ANDROID_CERT_SHA256", "aa:bb, cc:dd")]).await;
    let got = statements(&bytes(get(&app, "/api/assetlinks.json", &[]).await).await);
    let mine = vec!["AA:BB".to_owned(), "CC:DD".to_owned()];
    assert_eq!(got.len(), 2);
    assert!(got.iter().all(|(_, _, prints)| *prints == mine));
    assert_eq!(got[1].1, vec![login]);
}

#[tokio::test]
async fn never_leaves_the_directory() {
    let outer = temp_dir();
    write(outer.join("secret.txt"), "secret");
    let dir = outer.join("site");
    write(dir.join("index.html"), "<html><head></head>app</html>");
    let app = app(&dir).await;
    for path in [
        "/../secret.txt",
        "/%2e%2e/secret.txt",
        "/..%2fsecret.txt",
        "/_app/../../secret.txt",
        "/%2e%2e%2fsecret.txt",
        "/a%5c..%5csecret.txt",
    ] {
        let res = get(&app, path, &[]).await;
        assert_ne!(res.status(), StatusCode::OK, "{path}");
        assert!(!text(res).await.contains("secret"), "{path}");
    }
    // Nor through a link inside it.
    std::os::unix::fs::symlink(outer.join("secret.txt"), dir.join("link.txt")).unwrap();
    let res = get(&app, "/link.txt", &[]).await;
    assert_eq!(res.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn answers_other_methods_with_a_404() {
    let app = app(&site()).await;
    let res = send(&app, "POST", "/share", &[]).await;
    assert_eq!(res.status(), StatusCode::NOT_FOUND);
}

mod models {
    use super::*;

    fn models_dir() -> (PathBuf, String) {
        let dir = temp_dir();
        let name = format!("{}.gz", "a".repeat(64));
        write(dir.join(&name), "model bytes");
        write(dir.join("notes.txt"), "not a model file");
        (dir, name)
    }

    #[tokio::test]
    async fn serves_model_dirs_hash_named_files_to_any_origin_cached_for_good() {
        let (models, name) = models_dir();
        let app = app_with(&site(), &[("ENSYDO_MODEL_DIR", models.to_str().unwrap())]).await;
        let res = get(
            &app,
            &format!("/models/{name}"),
            &[("origin", "https://localhost")],
        )
        .await;
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(h(&res, "access-control-allow-origin"), Some("*"));
        assert_eq!(
            h(&res, "cache-control"),
            Some("public, max-age=31536000, immutable")
        );
        assert_eq!(text(res).await, "model bytes");
        for path in [
            "/models/notes.txt".to_owned(),
            format!("/models/{}.gz", "b".repeat(64)),
        ] {
            let miss = get(&app, &path, &[]).await;
            assert_eq!(miss.status(), StatusCode::NOT_FOUND);
            assert!(miss.headers().get("access-control-allow-origin").is_none());
        }
    }

    #[tokio::test]
    async fn serves_none_without_model_dir_or_when_model_url_names_another_place() {
        let (models, name) = models_dir();
        let plain = app(&site()).await;
        assert_eq!(
            get(&plain, &format!("/models/{name}"), &[]).await.status(),
            StatusCode::NOT_FOUND
        );
        let elsewhere = app_with(
            &site(),
            &[
                ("ENSYDO_MODEL_DIR", models.to_str().unwrap()),
                ("ENSYDO_MODEL_URL", "https://models.example/ensydo"),
            ],
        )
        .await;
        assert_eq!(
            get(&elsewhere, &format!("/models/{name}"), &[])
                .await
                .status(),
            StatusCode::NOT_FOUND
        );
        // And the app may fetch from MODEL_URL's origin, and from nowhere else new.
        let csp = get(&elsewhere, "/", &[]).await;
        let ai = AI_ORIGINS.join(" ");
        assert!(
            h(&csp, "content-security-policy")
                .unwrap()
                .contains(&format!(
                    "connect-src 'self' https://api.todoist.com https://app.ensydo.com {ai} https://models.example;"
                ))
        );
    }

    #[test]
    fn narrows_the_downloads_bucket_to_its_path() {
        let s3 = |endpoint: &str| ensydo_server::config::S3Config {
            endpoint: url::Url::parse(endpoint).unwrap(),
            bucket: "downloads-test".into(),
            region: "eu-1".into(),
            access_key_id: "k".into(),
            secret_access_key: "s".into(),
            session_token: None,
        };
        let none = ensydo_server::config::ModelsConfig::default();
        assert_eq!(
            model_source(&none, Some(&s3("https://s3.storage.example"))).as_deref(),
            Some("https://s3.storage.example/downloads-test/")
        );
        assert_eq!(
            model_source(&none, Some(&s3("https://store.example/s3/"))).as_deref(),
            Some("https://store.example/s3/downloads-test/")
        );
        assert_eq!(model_source(&none, None), None);
    }

    #[test]
    fn scripts_with_a_src_are_not_hashed() {
        let csp = content_security_policy(
            "<script src=\"/a.js\"></script><script>x()</script>",
            "'none'",
            None,
        );
        assert_eq!(csp.matches("'sha256-").count(), 1);
    }
}

mod compressed {
    use super::*;

    const CHUNK: &str = "export const f = (a) => a + 1;";

    fn build() -> PathBuf {
        let dir = temp_dir();
        write(
            dir.join("index.html"),
            "<!doctype html><script>boot()</script>raw html",
        );
        write(dir.join("index.html.br"), "br html");
        write(dir.join("index.html.gz"), "gz html");
        write(dir.join("_app/immutable/chunks/D.js"), CHUNK);
        write(dir.join("_app/immutable/chunks/D.js.br"), "br js");
        write(dir.join("_app/immutable/chunks/D.js.gz"), "gz js");
        write(dir.join("icon.png"), [0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
        dir
    }

    #[tokio::test]
    async fn sends_a_hashed_chunk_brotlid_gzipped_or_raw_by_accept_encoding() {
        let app = app(&build()).await;
        let path = "/_app/immutable/chunks/D.js";
        let brotli = get(
            &app,
            path,
            &[("accept-encoding", "gzip, deflate, br, zstd")],
        )
        .await;
        assert_eq!(h(&brotli, "content-encoding"), Some("br"));
        assert_eq!(bytes(brotli).await, b"br js");
        let gzipped = get(&app, path, &[("accept-encoding", "gzip, deflate")]).await;
        assert_eq!(h(&gzipped, "content-encoding"), Some("gzip"));
        assert_eq!(bytes(gzipped).await, b"gz js");
        let refused = get(&app, path, &[("accept-encoding", "br;q=0, gzip;q=0")]).await;
        assert_eq!(h(&refused, "content-encoding"), None);
        for res in [
            get(&app, path, &[("accept-encoding", "br")]).await,
            get(&app, path, &[]).await,
        ] {
            assert_eq!(res.status(), StatusCode::OK);
            assert!(h(&res, "content-type").unwrap().contains("javascript"));
            assert_eq!(
                h(&res, "cache-control"),
                Some("public, max-age=31536000, immutable")
            );
            assert_eq!(h(&res, "vary"), Some("Accept-Encoding"));
        }
        let raw = get(&app, path, &[]).await;
        assert_eq!(h(&raw, "content-encoding"), None);
        assert_eq!(h(&raw, "content-length"), Some("30"));
        assert_eq!(text(raw).await, CHUNK);
        // An image has no siblings.
        let png = get(&app, "/icon.png", &[("accept-encoding", "br")]).await;
        assert_eq!(h(&png, "content-encoding"), None);
        assert_eq!(h(&png, "content-type"), Some("image/png"));
    }

    #[tokio::test]
    async fn sends_the_app_page_compressed_too_with_its_csp_on_every_route() {
        let app = app(&build()).await;
        for path in ["/", "/l/abc", "/index.html"] {
            let res = get(&app, path, &[("accept-encoding", "br")]).await;
            assert_eq!(h(&res, "content-encoding"), Some("br"), "{path}");
            assert!(
                h(&res, "content-security-policy")
                    .unwrap()
                    .contains("frame-ancestors 'none'")
            );
            assert_eq!(h(&res, "cache-control"), Some("no-cache"));
            assert_eq!(bytes(res).await, b"br html");
        }
    }

    #[tokio::test]
    async fn answers_a_conditional_request_with_an_empty_304_while_unchanged() {
        let app = app(&build()).await;
        for path in ["/", "/l/abc", "/_app/immutable/chunks/D.js"] {
            let first = get(&app, path, &[("accept-encoding", "br")]).await;
            let modified = h(&first, "last-modified").unwrap().to_owned();
            let again = get(
                &app,
                path,
                &[("accept-encoding", "br"), ("if-modified-since", &modified)],
            )
            .await;
            assert_eq!(again.status(), StatusCode::NOT_MODIFIED, "{path}");
            assert_eq!(h(&again, "last-modified"), Some(modified.as_str()));
            assert_eq!(h(&again, "cache-control"), h(&first, "cache-control"));
            assert_eq!(h(&again, "vary"), Some("Accept-Encoding"));
            // Not the file's length (axum may add an empty body's own).
            assert!(matches!(h(&again, "content-length"), None | Some("0")));
            assert!(bytes(again).await.is_empty());
            // A copy from another time (an older build, or a rollback's newer one): the file.
            let parsed = httpdate::parse_http_date(&modified).unwrap();
            for since in [
                httpdate::fmt_http_date(parsed - std::time::Duration::from_secs(60)),
                httpdate::fmt_http_date(parsed + std::time::Duration::from_secs(60)),
                "not a date".to_owned(),
            ] {
                let stale = get(
                    &app,
                    path,
                    &[("accept-encoding", "br"), ("if-modified-since", &since)],
                )
                .await;
                assert_eq!(stale.status(), StatusCode::OK, "{path} {since}");
            }
        }
        let modified = h(&get(&app, "/", &[]).await, "last-modified")
            .unwrap()
            .to_owned();
        let head = send(&app, "HEAD", "/", &[("if-modified-since", &modified)]).await;
        assert_eq!(head.status(), StatusCode::NOT_MODIFIED);
        // Asked by ETag, which these files don't have: the file, not a 304.
        let by_tag = get(
            &app,
            "/",
            &[("if-modified-since", &modified), ("if-none-match", "\"x\"")],
        )
        .await;
        assert_eq!(by_tag.status(), StatusCode::OK);
        let head = send(&app, "HEAD", "/", &[]).await;
        assert_eq!(head.status(), StatusCode::OK);
        assert!(bytes(head).await.is_empty());
    }
}

#[test]
fn web_build_reads_the_builds_version() {
    let build = temp_dir();
    assert_eq!(web_build(build.to_str()), None);
    assert_eq!(web_build(None), None);
    write(
        build.join("_app/version.json"),
        r#"{"version":"1764500000000"}"#,
    );
    assert_eq!(web_build(build.to_str()).as_deref(), Some("1764500000000"));
}
