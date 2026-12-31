//! Sending pushes: a port of push.ts' and wake.ts' sending side. Reminders go to browsers as Web
//! Push messages (the scheduler, `reminders`) and by email (`reminder_mail`); Android phones get
//! content-free wakes when their data changed elsewhere (`wake`). Both go out as RFC 8291
//! messages (`ece`) signed with the server's VAPID key (`vapid`), through the outbound client
//! for user-given addresses (`web_push`). The routes that store subscriptions and reminders are
//! routes/push.rs.
//!
//! FCM wakes (wake.ts `fcmSender`) go to Firebase's HTTP v1 API with an access token for the
//! service account (`google_auth`), where FCM_SERVICE_ACCOUNT is set. A key that can't be read
//! doesn't stop the server (TS fails at the first send): FCM devices are skipped and keep their
//! subscription.

use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use deadpool_postgres::Pool;

use crate::config::Config;
use crate::outbound::OutboundError;

mod ece;
pub mod invitations;
pub mod reminder_mail;
pub mod reminders;
pub mod vapid;
pub mod wake;
pub mod web_push;

pub use ece::EceError;
pub use vapid::{VapidKeys, vapid_keys};
pub use web_push::{Delivery, Subscription, WebPush};

/// A boxed future, for the senders behind trait objects (tests swap in their own).
pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// What became of one push.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sent {
    /// The push service took it.
    Ok,
    /// The subscription no longer exists (or may never be sent to): drop it.
    Gone,
    /// Not sent, and the subscription stays: a transport this server doesn't send with yet.
    Skipped,
}

impl Sent {
    /// As the TS senders' results read (`'ok' | 'gone'`), for logs and spans.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Ok => "ok",
            Self::Gone => "gone",
            Self::Skipped => "skipped",
        }
    }
}

/// RFC 8030's `Urgency`, as wake.ts uses it: `high` only when a notification is likely soon.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Urgency {
    /// `normal`
    Normal,
    /// `high`
    High,
}

impl Urgency {
    /// The header's value.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Normal => "normal",
            Self::High => "high",
        }
    }
}

/// Why a push wasn't sent. The texts never name the endpoint: it's a capability URL.
#[derive(Debug, thiserror::Error)]
pub enum PushError {
    /// The endpoint isn't a URL a request can go to.
    #[error("the endpoint isn't a URL")]
    BadEndpoint,
    /// The subscription's keys aren't base64.
    #[error("the subscription's keys aren't base64")]
    BadKeys,
    /// The payload couldn't be encrypted to the subscription.
    #[error("{0}")]
    Encrypt(EceError),
    /// The push service answered with this status (other than 2xx, 404, 410).
    #[error("Received unexpected response code {0}")]
    Status(u16),
    /// The request failed or timed out.
    #[error("{0}")]
    Outbound(OutboundError),
    /// The VAPID key couldn't be read.
    #[error("VAPID key: {0}")]
    Db(String),
    /// FCM answered this status (wake.ts `FCM answered ${status}`).
    #[error("FCM answered {0}")]
    Fcm(u16),
    /// No access token for FCM.
    #[error("FCM sign-in: {0}")]
    Auth(crate::google_auth::GoogleAuthError),
    /// The send took longer than the scheduler allows.
    #[error("timed out after {} ms", .0.as_millis())]
    Timeout(Duration),
}

impl PushError {
    /// The push service's status, if it answered (web-push's `statusCode`).
    #[must_use]
    pub fn status(&self) -> Option<u16> {
        match self {
            Self::Status(status) | Self::Fcm(status) => Some(*status),
            _ => None,
        }
    }
}

/// The wall clock in Unix seconds, for the VAPID JWT's expiry.
#[expect(
    clippy::disallowed_methods,
    reason = "the server is a shell: the JWT's expiry needs the wall clock"
)]
pub(crate) fn unix_now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

/// Sends one Web Push message to a browser (push.ts `PushSender`).
pub trait PushSend: Send + Sync {
    /// Sends `payload` (JSON) to `subscription`.
    fn send<'a>(
        &'a self,
        subscription: &'a Subscription,
        payload: &'a str,
        delivery: Delivery<'a>,
    ) -> BoxFuture<'a, Result<Sent, PushError>>;
}

/// push.ts `webPushSender`
impl PushSend for WebPush {
    fn send<'a>(
        &'a self,
        subscription: &'a Subscription,
        payload: &'a str,
        delivery: Delivery<'a>,
    ) -> BoxFuture<'a, Result<Sent, PushError>> {
        Box::pin(WebPush::send(
            self,
            subscription,
            payload.as_bytes(),
            delivery,
        ))
    }
}

/// The server's senders: what main.ts hands `createApp` (`wake`) and the reminder scheduler.
#[derive(Clone)]
pub struct Push {
    /// Wakes Android devices when their data changed elsewhere (`ctx.waker`): sync and the
    /// routes call [`wake::Waker::notify`].
    pub waker: Arc<wake::Waker>,
    /// Sends Web Push messages: reminders and invitations.
    pub web: Arc<dyn PushSend>,
    /// How many invitations' notices go out at a time ([`invitations::push`]).
    pub(crate) notices: Arc<tokio::sync::Semaphore>,
}

impl std::fmt::Debug for Push {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Push").finish_non_exhaustive()
    }
}

impl Push {
    /// The senders for `config`: Web Push signed with the database's VAPID key and
    /// VAPID_SUBJECT, wakes debounced over 30 seconds.
    ///
    /// # Errors
    /// The system's CA certificates can't be read.
    pub fn new(config: &Config, pool: &Pool) -> Result<Self, String> {
        let web = WebPush::new(pool.clone(), &config.vapid_subject).map_err(|e| e.to_string())?;
        let wake = wake::WakeSender::new(
            web.clone(),
            config.fcm.as_ref().map(wake::FcmSender::from_config),
        );
        Ok(Self {
            waker: wake::Waker::new(pool.clone(), Some(Arc::new(wake)), wake::DEBOUNCE),
            web: Arc::new(web),
            notices: Arc::new(tokio::sync::Semaphore::new(invitations::AT_ONCE)),
        })
    }
}
