//! Telling users' devices that something changed for them: the part of events.ts' `ChangeFeed`
//! (`notify`, `notifyViewers`) the sharing, group, agent and view-link routes call, handed to
//! the server's [`ChangeFeed`](crate::feed::ChangeFeed): it wakes this process's event streams at
//! once and NOTIFYs `ensydo_changes` for the other processes (the TS server's too). Sleeping
//! phones get a wake push (`onChange`, the Waker in `crate::push::wake`).

use uuid::Uuid;

use crate::http::AppState;
use crate::push::wake::Changed;

/// `feed.notify(users, exceptSession, by)` as the routes call it: these users' devices pull, but
/// the session that made the change. Each user once, in the order given. The change's author
/// (`by`, which TS passes wherever it passes the session) is that session's user, so another
/// user's phones are woken at high urgency.
pub async fn notify(state: &AppState, users: &[Uuid], except: Option<Uuid>) {
    let by = match except {
        Some(session) => session_user(state, session).await,
        None => None,
    };
    notify_by(state, users, except, by);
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
pub fn notify_by(state: &AppState, users: &[Uuid], except: Option<Uuid>, by: Option<Uuid>) {
    state.feed.notify(&once_each(users), except);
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

/// `feed.notifyViewers(spaceIds)`: whoever has these lists open through their read-only link
/// fetches them again; like [`notify`], without waking anyone's phone.
pub async fn notify_viewers(state: &AppState, spaces: &[Uuid]) {
    let spaces: Vec<String> = spaces.iter().map(Uuid::to_string).collect();
    state.feed.notify_viewers(&spaces);
}

/// The users as the feed keys them, each once, in the order given.
fn once_each(users: &[Uuid]) -> Vec<String> {
    let mut keys: Vec<String> = Vec::with_capacity(users.len());
    for user in users {
        let key = user.to_string();
        if !keys.contains(&key) {
            keys.push(key);
        }
    }
    keys
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_user_once_in_order() {
        let a = Uuid::from_u128(1);
        let b = Uuid::from_u128(2);
        assert_eq!(once_each(&[b, a, b]), vec![b.to_string(), a.to_string()]);
    }
}
