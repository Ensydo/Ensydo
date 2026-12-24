//! What a request still sends when its answer is ready: a body over a limit, an upload over the
//! quota, a request without a session.
//!
//! hyper closes a connection whose body nobody reads any more, and bytes arriving after that make
//! the kernel reset it. A client that sends its whole body before it reads (browsers, `OkHttp`), or
//! a proxy in between, then loses the answer: a refusal looks like being offline, and the app sends
//! the upload again. So the rest is read and thrown away before the answer goes out, within limits
//! (nginx's "lingering close" does the same, with these times).

use std::pin::Pin;
use std::sync::{Arc, Mutex, PoisonError};
use std::task::{Context, Poll};
use std::time::Duration;

use axum::body::{Body, Bytes, HttpBody};
use axum::extract::Request;
use axum::middleware::Next;
use axum::response::Response;
use http::header;
use http_body::{Frame, SizeHint};
use http_body_util::BodyExt;

/// The most that's read on for one request: a file of the default size limit
/// (`ENSYDO_MAX_FILE_MB`) fits. A body that says it's longer gets its answer at once.
const MAX_BYTES: u64 = 32 * 1024 * 1024;
/// The longest that's read on for one request.
const MAX_TIME: Duration = Duration::from_secs(30);
/// How long the client may send nothing before its answer goes out.
const MAX_IDLE: Duration = Duration::from_secs(5);

/// A request's body, shared by whoever handles it and [`read_on`].
#[derive(Clone)]
struct Shared(Arc<Mutex<Inner>>);

struct Inner {
    body: Body,
    /// Asked for at least once: from then on a client that waits for `100 Continue` sends.
    asked: bool,
    /// Ended or failed: there's nothing more to ask for.
    over: bool,
}

impl Shared {
    fn new(body: Body) -> Self {
        Self(Arc::new(Mutex::new(Inner {
            over: body.is_end_stream(),
            asked: false,
            body,
        })))
    }

    fn with<T>(&self, f: impl FnOnce(&mut Inner) -> T) -> T {
        f(&mut self.0.lock().unwrap_or_else(PoisonError::into_inner))
    }
}

impl HttpBody for Shared {
    type Data = Bytes;
    type Error = axum::Error;

    fn poll_frame(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, axum::Error>>> {
        self.with(|inner| {
            if inner.over {
                return Poll::Ready(None);
            }
            inner.asked = true;
            let frame = Pin::new(&mut inner.body).poll_frame(cx);
            if let Poll::Ready(None | Some(Err(_))) = frame {
                inner.over = true;
            }
            frame
        })
    }

    fn is_end_stream(&self) -> bool {
        self.with(|inner| inner.over || inner.body.is_end_stream())
    }

    fn size_hint(&self) -> SizeHint {
        self.with(|inner| inner.body.size_hint())
    }
}

/// Middleware: holds an answer back until the request's body is in, as far as the limits go.
pub(crate) async fn read_on(req: Request, next: Next) -> Response {
    if req.body().is_end_stream() {
        return next.run(req).await;
    }
    let waits = req.headers().contains_key(header::EXPECT);
    let (parts, body) = req.into_parts();
    let rest = Shared::new(body);
    let res = next
        .run(Request::from_parts(parts, Body::new(rest.clone())))
        .await;
    // A client that asked first (`Expect: 100-continue`) and was never told to go on sends
    // nothing: asking for its body now would tell it to.
    if !waits || rest.with(|inner| inner.asked) {
        discard(rest).await;
    }
    res
}

/// Reads `rest` to its end or to the first limit it meets.
async fn discard(mut rest: Shared) {
    // By what's still to come when that's known, so a body that can't be read whole costs nothing.
    if rest.is_end_stream() || rest.size_hint().lower() > MAX_BYTES {
        return;
    }
    let reading = async {
        let mut read = 0;
        while let Ok(Some(Ok(frame))) = tokio::time::timeout(MAX_IDLE, rest.frame()).await {
            read += frame.data_ref().map_or(0, |data| data.len() as u64);
            if read > MAX_BYTES {
                break;
            }
        }
    };
    // Past the time the answer goes out as it is: a client still sending may lose it.
    let _ = tokio::time::timeout(MAX_TIME, reading).await;
}

#[cfg(test)]
mod tests {
    use std::convert::Infallible;
    use std::sync::atomic::{AtomicU64, Ordering};

    use axum::Router;
    use axum::routing::post;
    use futures_util::stream;
    use http::StatusCode;
    use tokio::time::Instant;
    use tower::ServiceExt;

    use super::*;

    const CHUNK: u64 = 1024 * 1024;

    /// A body of `chunks` MiB, one each `every`, and how many MiB were taken from it.
    fn body(chunks: u64, every: Duration) -> (Body, Arc<AtomicU64>) {
        let taken = Arc::new(AtomicU64::new(0));
        let count = Arc::clone(&taken);
        let body = Body::from_stream(stream::unfold(0, move |sent| {
            let count = Arc::clone(&count);
            async move {
                if sent == chunks {
                    return None;
                }
                tokio::time::sleep(every).await;
                count.fetch_add(1, Ordering::Relaxed);
                let chunk = Bytes::from(vec![0; usize::try_from(CHUNK).unwrap_or(0)]);
                Some((Ok::<_, Infallible>(chunk), sent + 1))
            }
        }));
        (body, taken)
    }

    /// The refusal of a handler that reads nothing, and how long it took.
    async fn refuse(req: Request) -> (StatusCode, Duration) {
        let app = Router::new()
            .route("/", post(async || StatusCode::PAYLOAD_TOO_LARGE))
            .layer(axum::middleware::from_fn(read_on));
        let start = Instant::now();
        let res = app.oneshot(req).await.unwrap();
        (res.status(), start.elapsed())
    }

    #[tokio::test(start_paused = true)]
    async fn the_rest_of_a_refused_body_is_read_before_the_answer() {
        let (body, taken) = body(20, Duration::from_millis(100));
        let (status, took) = refuse(Request::post("/").body(body).unwrap()).await;
        assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
        assert_eq!(taken.load(Ordering::Relaxed), 20);
        assert!(took < MAX_IDLE, "{took:?}");
    }

    #[tokio::test(start_paused = true)]
    async fn an_endless_body_is_read_only_up_to_the_limits() {
        // Fast: by its bytes.
        let (fast, taken) = body(1000, Duration::ZERO);
        refuse(Request::post("/").body(fast).unwrap()).await;
        assert_eq!(taken.load(Ordering::Relaxed), MAX_BYTES / CHUNK + 1);
        // Slow: by the time, though it never stops for long.
        let (slow, _) = body(1000, Duration::from_secs(4));
        let (_, took) = refuse(Request::post("/").body(slow).unwrap()).await;
        assert_eq!(took.as_secs(), MAX_TIME.as_secs());
        // Stalled: soon.
        let (stalled, _) = body(1, Duration::from_secs(3600));
        let (_, took) = refuse(Request::post("/").body(stalled).unwrap()).await;
        assert_eq!(took.as_secs(), MAX_IDLE.as_secs());
    }

    #[tokio::test(start_paused = true)]
    async fn a_body_that_says_its_too_long_is_answered_at_once() {
        let long = Body::from(vec![0; usize::try_from(MAX_BYTES + 1).unwrap()]);
        let rest = Shared::new(long);
        discard(rest.clone()).await;
        assert!(!rest.with(|inner| inner.asked));
    }

    #[tokio::test(start_paused = true)]
    async fn a_client_waiting_to_be_told_to_send_is_not_told_to() {
        let (body, taken) = body(5, Duration::from_millis(1));
        let req = Request::post("/")
            .header("expect", "100-continue")
            .body(body)
            .unwrap();
        refuse(req).await;
        assert_eq!(taken.load(Ordering::Relaxed), 0);
    }
}
