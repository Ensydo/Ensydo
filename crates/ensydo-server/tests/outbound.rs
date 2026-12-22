//! The outbound clients against a server on this machine: a trusted client reaches it, a public
//! one refuses it by address and by name, and bodies are cut at their limit and their deadline.

#![expect(
    clippy::unwrap_used,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::time::Duration;

use axum::Router;
use axum::routing::get;
use ensydo_server::outbound::{Body, Client, OutboundError, read_body};
use http::{Request, StatusCode};
use tokio::time::Instant;

/// A server on 127.0.0.1: `/small`, `/big` (1 MB) and `/slow` (answers after 5 s).
async fn serve() -> u16 {
    let app = Router::new()
        .route("/small", get(|| async { "hello" }))
        .route(
            "/count",
            axum::routing::post(|body: axum::body::Bytes| async move { body.len().to_string() }),
        )
        .route("/big", get(|| async { vec![b'x'; 1024 * 1024] }))
        .route(
            "/slow",
            get(|| async {
                tokio::time::sleep(Duration::from_secs(5)).await;
                "late"
            }),
        );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    port
}

fn get_req(url: &str) -> Request<Body> {
    Request::get(url).body(Body::empty()).unwrap()
}

fn soon(secs: u64) -> Instant {
    Instant::now() + Duration::from_secs(secs)
}

#[tokio::test]
async fn a_trusted_client_reaches_the_operator_s_hosts() {
    let port = serve().await;
    let client = Client::trusted().unwrap();
    let res = client
        .send(get_req(&format!("http://127.0.0.1:{port}/small")), soon(5))
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let body = read_body(res.into_body(), 100, soon(5)).await.unwrap();
    assert_eq!(&body[..], b"hello");
    // By name too: the resolver lets private addresses through for it.
    let res = client
        .send(get_req(&format!("http://localhost:{port}/small")), soon(5))
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
}

#[tokio::test]
async fn a_public_client_refuses_the_server_s_own_network() {
    let port = serve().await;
    let client = Client::public().unwrap();
    for url in [
        format!("http://127.0.0.1:{port}/small"),
        format!("http://[::1]:{port}/small"),
        // A name that resolves to a blocked address, refused when it connects.
        format!("http://localhost:{port}/small"),
    ] {
        let err = client.send(get_req(&url), soon(5)).await.unwrap_err();
        assert!(matches!(err, OutboundError::Blocked), "{url}: {err}");
    }
}

#[tokio::test]
async fn bodies_stop_at_their_limit_and_their_deadline() {
    let port = serve().await;
    let client = Client::trusted().unwrap();
    let res = client
        .send(get_req(&format!("http://127.0.0.1:{port}/big")), soon(5))
        .await
        .unwrap();
    let err = read_body(res.into_body(), 1000, soon(5)).await.unwrap_err();
    assert!(matches!(err, OutboundError::TooLarge), "{err}");
    let deadline = Instant::now() + Duration::from_millis(200);
    let err = client
        .send(get_req(&format!("http://127.0.0.1:{port}/slow")), deadline)
        .await
        .unwrap_err();
    assert!(matches!(err, OutboundError::Timeout), "{err}");
    // An empty body reads as empty.
    let err = read_body(Body::empty(), 10, soon(1)).await;
    assert!(err.is_ok());
}

#[tokio::test]
async fn a_streamed_body_goes_up_whole() {
    let port = serve().await;
    let chunks = (0..64).map(|_| Ok::<_, std::io::Error>(vec![b'x'; 16 * 1024]));
    let req = Request::post(format!("http://127.0.0.1:{port}/count"))
        .header("content-length", (64 * 16 * 1024).to_string())
        .body(Body::from_stream(futures_util::stream::iter(chunks)))
        .unwrap();
    let res = Client::trusted().unwrap().send(req, soon(5)).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let body = read_body(res.into_body(), 100, soon(5)).await.unwrap();
    assert_eq!(&body[..], b"1048576");
}

#[test]
fn blocks_the_rarer_ways_to_a_private_address() {
    for ip in [
        "64:ff9b:1::a00:1",
        "2001:0:1::1",
        "fec0::1",
        "::ffff:0:10.0.0.1",
    ] {
        assert!(
            ensydo_server::outbound::is_blocked_address(ip.parse().unwrap()),
            "{ip}"
        );
    }
}
