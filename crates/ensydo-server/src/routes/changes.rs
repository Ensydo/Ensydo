//! Telling users' devices that something changed for them: the part of events.ts' `ChangeFeed`
//! (`notify`, `notifyViewers`) the sharing, group, agent and view-link routes call, handed to
//! the server's [`ChangeFeed`](crate::feed::ChangeFeed): it wakes this process's event streams at
//! once and NOTIFYs `ensydo_changes` for the other processes (the TS server's too). Wake pushes
//! to sleeping phones (`onChange`) come with web push.

use uuid::Uuid;

use crate::http::AppState;

/// `feed.notify(users, exceptSession)`: these users' devices pull, but the session that made the
/// change. Each user once, in the order given.
pub async fn notify(state: &AppState, users: &[Uuid], except: Option<Uuid>) {
    state.feed.notify(&once_each(users), except);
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
