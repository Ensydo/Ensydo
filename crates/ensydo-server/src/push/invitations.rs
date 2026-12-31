//! Telling someone's browsers that an invitation (to a list or a group), or a request to share one
//! with them, waits for their answer (AbsnXt3G). Who it's from and what it's to, the app shows once
//! it's open: the push says only what kind of notice it is, not even whose account it's for.

use std::time::Duration;

use deadpool_postgres::Pool;
use futures_util::StreamExt;
use uuid::Uuid;

use super::reminders::{USER_CONCURRENCY, push_one, subscriptions};
use super::{Delivery, Push, Urgency, web_push};
use crate::error::ApiError;

/// The whole message (`InvitationPushData`).
pub const PAYLOAD: &str = "{\"type\":\"invitation\"}";

/// Kept a day for a browser that's closed. No topic: the push service would read it.
const DELIVERY: Delivery<'static> = Delivery {
    ttl: 24 * 60 * 60,
    urgency: Urgency::Normal,
    topic: None,
};

/// How many invitations are told of at a time in this process; the others wait their turn,
/// so slow push services can't pile up connections.
pub(super) const AT_ONCE: usize = 8;

/// How long the pushes of one invitation may take together: nobody misses more than a hint.
const BUDGET: Duration = Duration::from_secs(30);

/// Pushes [`PAYLOAD`] to every browser of `to` with notifications on.
///
/// # Errors
/// The database fails while reading the subscriptions.
pub async fn push(pool: &Pool, push: &Push, to: Uuid) -> Result<(), ApiError> {
    let _turn = push.notices.acquire().await;
    let send = push.web.as_ref();
    let subs = subscriptions(pool, &[to]).await?;
    let all = futures_util::stream::iter(subs.into_values().flatten()).for_each_concurrent(
        USER_CONCURRENCY,
        |subscription| async move {
            push_one(
                send,
                pool,
                &subscription,
                PAYLOAD,
                DELIVERY,
                web_push::SEND_TIMEOUT,
            )
            .await;
        },
    );
    if tokio::time::timeout(BUDGET, all).await.is_err() {
        tracing::warn!("invitations: gave up on the rest of one account's pushes");
    }
    Ok(())
}
