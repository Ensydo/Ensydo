//! Telling users' devices that something changed for them: the part of events.ts' `ChangeFeed`
//! (`notify`, `notifyViewers`) the sharing, group and view-link routes call.
//!
//! The Rust server has no in-process feed of its own yet (the sync routes bring it, with the
//! event streams). Until then a change goes out the way `ChangeFeed.broadcast` sends it to the
//! other server processes on the database: a NOTIFY on `ensydo_changes` with the users (`u`) and
//! the session that made it (`x`). Every process's listener (the TS server's, and this one's once
//! it has a feed) hears it and wakes the streams it holds, since the sender's origin (`o`) is
//! never its own. Sleeping phones get a wake push (`onChange`, the Waker in `crate::push::wake`).

use serde::Serialize;
use uuid::Uuid;

use crate::http::AppState;
use crate::push::wake::Changed;
use crate::random;

/// events.ts `CHANNEL`
const CHANNEL: &str = "ensydo_changes";
/// Users per NOTIFY: payloads must stay under Postgres's 8000 bytes (a uuid is 36): `CHUNK`.
const CHUNK: usize = 100;

/// A NOTIFY payload, as events.ts' `Message`: the sending process (`o`), who changed (`u`) and
/// the session that made it (`x`, left out when none).
#[derive(Serialize)]
struct Message<'a> {
    o: &'a str,
    u: &'a [String],
    #[serde(skip_serializing_if = "Option::is_none")]
    x: Option<String>,
}

/// Sends `keys` (user ids, or read-only links' viewer keys) to every listener, except the session
/// `except`. A failure is logged and dropped, as `broadcast`'s are: apps pull when their stream
/// reconnects.
async fn broadcast(state: &AppState, keys: Vec<String>, except: Option<Uuid>) {
    if keys.is_empty() {
        return;
    }
    let origin = Uuid::from_bytes(random::bytes::<16>()).to_string();
    let db = match state.pool.get().await {
        Ok(db) => db,
        Err(err) => {
            tracing::warn!(error = %err, "change notify failed");
            return;
        }
    };
    for chunk in keys.chunks(CHUNK) {
        let message = Message {
            o: &origin,
            u: chunk,
            x: except.map(|id| id.to_string()),
        };
        let Ok(payload) = serde_json::to_string(&message) else {
            continue;
        };
        if let Err(err) = db
            .execute("select pg_notify($1, $2)", &[&CHANNEL, &payload])
            .await
        {
            tracing::warn!(error = %err, "change notify failed");
        }
    }
}

/// `feed.notify(users, exceptSession, by)` as the routes call it: these users' devices pull, but
/// the session that made the change. Each user once, in the order given. The change's author
/// (`by`, which TS passes wherever it passes the session) is that session's user, so another
/// user's phones are woken at high urgency.
pub async fn notify(state: &AppState, users: &[Uuid], except: Option<Uuid>) {
    let by = match except {
        Some(session) => session_user(state, session).await,
        None => None,
    };
    notify_by(state, users, except, by).await;
}

/// The user a session belongs to; none when it's gone (or the database fails: the wake then goes
/// out at normal urgency, as without an author).
async fn session_user(state: &AppState, session: Uuid) -> Option<Uuid> {
    let db = state.pool.get().await.ok()?;
    let row = db
        .query_opt("select user_id from sessions where id = $1", &[&session])
        .await
        .ok()??;
    row.try_get(0).ok()
}

/// `feed.notify(users, exceptSession, by)`: as [`notify`], and a change `by` someone other than
/// the user wakes that user's phones at high urgency (it may end in a notice).
pub async fn notify_by(state: &AppState, users: &[Uuid], except: Option<Uuid>, by: Option<Uuid>) {
    let mut keys: Vec<String> = Vec::with_capacity(users.len());
    for user in users {
        let key = user.to_string();
        if !keys.contains(&key) {
            keys.push(key);
        }
    }
    broadcast(state, keys, except).await;
    // After the event streams, as `onChange` runs (the Waker sends in the background).
    state.push.waker.notify(
        users.to_vec(),
        Changed {
            except,
            by,
            urgency: None,
        },
    );
}

/// events.ts `viewerKey`: the key read-only links' event streams listen on.
fn viewer_key(space: Uuid) -> String {
    format!("view:{space}")
}

/// `feed.notifyViewers(spaceIds)`: whoever has these lists open through their read-only link
/// fetches them again; like [`notify`], without waking anyone's phone.
pub async fn notify_viewers(state: &AppState, spaces: &[Uuid]) {
    broadcast(
        state,
        spaces.iter().copied().map(viewer_key).collect(),
        None,
    )
    .await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn messages_are_events_ts() {
        let users = vec!["a".to_owned()];
        let with = Message {
            o: "p",
            u: &users,
            x: Some("s".into()),
        };
        assert_eq!(
            serde_json::to_string(&with).ok().as_deref(),
            Some(r#"{"o":"p","u":["a"],"x":"s"}"#)
        );
        let without = Message {
            o: "p",
            u: &users,
            x: None,
        };
        assert_eq!(
            serde_json::to_string(&without).ok().as_deref(),
            Some(r#"{"o":"p","u":["a"]}"#)
        );
    }
}
