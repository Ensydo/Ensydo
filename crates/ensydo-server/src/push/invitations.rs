//! Telling someone's browsers that an invitation (to a list or a group), or a request to share one
//! with them, waits for their answer (AbsnXt3G). Who it's from and what it's to, the app shows once
//! it's open: the push says only what kind of notice it is, not even whose account it's for.

use deadpool_postgres::Pool;
use futures_util::StreamExt;
use uuid::Uuid;

use super::reminders::{USER_BUDGET, USER_CONCURRENCY, push_one, subscriptions};
use super::{Delivery, PushSend, Urgency, web_push};
use crate::error::ApiError;

/// The whole message (`InvitationPushData`).
pub const PAYLOAD: &str = "{\"type\":\"invitation\"}";

/// Kept a day for a browser that's closed; several waiting ones arrive as one.
const DELIVERY: Delivery<'static> = Delivery {
    ttl: 24 * 60 * 60,
    urgency: Urgency::Normal,
    topic: Some("invitation"),
};

/// Pushes [`PAYLOAD`] to every browser of `to` with notifications on.
///
/// # Errors
/// The database fails while reading the subscriptions.
pub async fn push(pool: &Pool, send: &dyn PushSend, to: Uuid) -> Result<(), ApiError> {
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
    if tokio::time::timeout(USER_BUDGET, all).await.is_err() {
        tracing::warn!("invitations: gave up on the rest of one account's pushes");
    }
    Ok(())
}
