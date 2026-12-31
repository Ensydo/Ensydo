//! This user's own profile space, as the web's `Profiles.sync` (`app/profiles.svelte.ts`) keeps
//! it: made once, its key and profile record on this device, and shared with everyone this user
//! shares a list with (and no one else). Only the native apps run it through the core (the web
//! has its own in TS), so it's behind the `screens` feature.
//!
//! **Made once:** the server hands out the space (`POST /profile/space`), one per account: it
//! takes a lock on the user's row, so two devices asking at once get the same one. Its key is
//! minted where it's first needed (`ensureProfile`), but only once a pull has listed the space
//! among this device's spaces with nothing in it: no records pulled ([`SyncEngine::cursors`] at
//! 0) and none stored here. A space the server just handed out that no pull has listed yet may
//! be another device's, whose key and records are on their way, so it's remembered and its key
//! waits for the next sync (`no_profile` until then). One step safer than the web, which mints
//! after any full pull: a second version 1 is what no other device, and nobody it's shared
//! with, could read. What's left is two devices minting for an empty space between the same two
//! pulls; the record's fixed id then merges their keys as any two writes.
//!
//! **Shared like a list key:** everyone in a list shared with this user gets the profile's key
//! sealed to them (`sealSpaceKey`, `kind: 'profile'`), once they have both keys and the list's
//! own member record names them with those keys (`vouched`): the server's word that someone is in
//! a list isn't enough. Those in no shared list any more are taken out of the profile space.
//! The key only goes out once its record is on the server (`profileKeySettled`): one that still
//! loses to another device's is one nobody could read the profile with. Until then the run
//! doesn't count as done, and the next sync sends it.
//!
//! [`SyncEngine::cursors`]: ensydo_kernel::sync::engine::SyncEngine::cursors

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::members::vouched;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::nesting::Sharer as _;
use ensydo_kernel::repo::settings::{own_avatar, update_settings};
use ensydo_kernel::sharing::{
    UserInfo, can_seal, ensure_profile, profile_key_settled, seal_space_key,
};
use ensydo_kernel::sync::storage::StorageAdapter as _;
use ensydo_kernel::sync::transport::{Method, encode_uri_component as enc};
use ensydo_types::protocol::{SpaceKind, SpaceRole};
use serde_json::{Value, json};

use super::sharer::CoreSharer;
use super::{Outcome, sharing_failure};
use crate::features::account::api::Failure;

/// What the last [`sync`] shared the profile with, so it asks the server again only when that
/// changes (the web's `sentTo`); per account.
#[derive(Debug, Default)]
pub(crate) struct Sent {
    /// The account.
    me: String,
    /// The profile space the server gave this account, before a sync stores it among the spaces.
    space: Option<String>,
    /// The people of each shared list as last read, with the list's members tag then: read again
    /// only when the tag changed (or there's none), and kept when reading fails.
    lists: BTreeMap<String, (Option<String>, Vec<UserInfo>)>,
    /// Whom the profile's key went to, and who was in a shared list; none until a run has checked
    /// the profile's members since the app started (so someone left there with nobody to share
    /// with is still taken out).
    to: Option<(BTreeSet<String>, BTreeSet<String>)>,
}

/// The engine's failure as the flow's.
fn engine(e: &ensydo_kernel::sync::engine::EngineError) -> Failure {
    Failure::from_engine(e)
}

/// This user's profile space, made if there is none yet: its key and its profile record on this
/// device. `no_profile` while this device can't make it safely (nothing pulled yet, a space no
/// pull has listed yet, or one whose key hasn't come here yet); the server's failure when it
/// can't be asked. With whether its profile record was made just now.
///
/// # Errors
/// `no_profile`, the server's, the engine's.
pub(crate) async fn own_space(
    s: &CoreSharer,
    sent: &RefCell<Sent>,
) -> Result<(String, bool), Failure> {
    let e = &s.engine;
    {
        let mut sent = sent.borrow_mut();
        if sent.me != s.me {
            *sent = Sent {
                me: s.me.clone(),
                ..Sent::default()
            };
        }
    }
    let stored = e
        .spaces()
        .await
        .map_err(|x| engine(&x))?
        .into_iter()
        .find(|x| x.kind == SpaceKind::Profile && x.role == SpaceRole::Owner)
        .map(|x| x.id);
    let remembered = sent.borrow().space.clone();
    if let Some(id) = stored.as_ref().or(remembered.as_ref())
        && e.current_key_id(id)
            .await
            .map_err(|x| engine(&x))?
            .is_some()
    {
        let made = ensure(s, id).await?;
        return Ok((id.clone(), made));
    }
    // Before everything is pulled, another device's key may still be on its way.
    if !e.pulled_all().await.map_err(|x| engine(&x))? {
        return Err(Failure::code("no_profile"));
    }
    let Some(id) = stored else {
        // Handed out now, maybe made by another device a moment ago: its key waits until a
        // pull lists the space (and shows whether anything is in it).
        if remembered.is_none() {
            let made = s.api.ok(Method::Post, "/profile/space", None).await?;
            let id = made
                .get("id")
                .and_then(Value::as_str)
                .filter(|id| !id.is_empty())
                .ok_or_else(|| Failure::code("failed"))?
                .to_owned();
            remember(sent, &id);
        }
        return Err(Failure::code("no_profile"));
    };
    if has_records(s, &id).await? {
        return Err(Failure::code("no_profile"));
    }
    let made = ensure(s, &id).await?;
    remember(sent, &id);
    Ok((id, made))
}

/// `ensureProfile`: whether the profile record was made now (it wasn't on this device before).
async fn ensure(s: &CoreSharer, id: &str) -> Result<bool, Failure> {
    let had = s
        .engine
        .storage
        .get(id)
        .await
        .map_err(|x| engine(&x.into()))?
        .is_some();
    ensure_profile(&s.engine, id)
        .await
        .map_err(|x| engine(&x))?;
    Ok(!had)
}

/// The profile space the server gave this account, remembered for it.
fn remember(sent: &RefCell<Sent>, id: &str) {
    sent.borrow_mut().space = Some(id.to_owned());
}

/// Whether space `id` has records: pulled from the server, or stored here.
async fn has_records(s: &CoreSharer, id: &str) -> Result<bool, Failure> {
    let cursors = s.engine.cursors().await.map_err(|x| engine(&x))?;
    if cursors
        .get(id)
        .and_then(Value::as_u64)
        .is_some_and(|c| c > 0)
    {
        return Ok(true);
    }
    Ok(s.engine
        .storage
        .get(id)
        .await
        .map_err(|x| engine(&x.into()))?
        .is_some())
}

/// `Profiles.sync`: the profile space made (see [`own_space`]) and shared with everyone in this
/// user's shared lists, after a sync. Whom it goes to is worked out on every run from what this
/// device knows (`vouched` is local), as the web's `sentTo`: a list's people are asked of the
/// server again only when its members tag changed, and the server only when that whom changed.
///
/// # Errors
/// `no_profile`, the server's, the engine's.
pub(crate) async fn sync(s: &CoreSharer, sent: &RefCell<Sent>) -> Result<Outcome, Failure> {
    let (space, made) = own_space(s, sent).await?;
    let e = &s.engine;
    let lists: Vec<_> = e
        .spaces()
        .await
        .map_err(|x| engine(&x))?
        .into_iter()
        .filter(|x| x.kind == SpaceKind::List && x.members >= 2)
        .collect();
    let mut known = std::mem::take(&mut sent.borrow_mut().lists);
    known.retain(|id, _| lists.iter().any(|l| l.id == *id));
    // Everyone in a shared list, and those of them the list names with both their keys.
    let mut people = BTreeSet::new();
    let mut named: BTreeMap<String, UserInfo> = BTreeMap::new();
    // A list whose people aren't known (not read since the app started, and it can't be read
    // now): nobody is taken out of the profile in this run, as they may be in it.
    let mut unknown = false;
    for list in &lists {
        let fresh = known
            .get(&list.id)
            .is_some_and(|(tag, _)| tag.is_some() && *tag == list.members_tag);
        if !fresh {
            // A list that can't be read (a 403 just after leaving it) keeps the people known.
            if let Ok(res) = s.members(&list.id).await {
                let users = res
                    .members
                    .into_iter()
                    .map(|p| p.user)
                    .filter(|u| u.id != s.me)
                    .collect();
                known.insert(list.id.clone(), (list.members_tag.clone(), users));
            }
        }
        let Some((_, users)) = known.get(&list.id) else {
            unknown = true;
            continue;
        };
        for u in users {
            people.insert(u.id.clone());
            if named.contains_key(&u.id)
                || !can_seal(Some(&u.public_key), u.kem_public_key.as_deref())
            {
                continue;
            }
            if vouched(e, &list.id, u).await.map_err(|x| engine(&x))? {
                named.insert(u.id.clone(), u.clone());
            }
        }
    }
    sent.borrow_mut().lists = known;
    // Both whom it goes to and everyone in a shared list: the profile's people follow both.
    let to = (named.keys().cloned().collect(), people.clone());
    if sent.borrow().to.as_ref() == Some(&to) {
        return Ok(Outcome::ProfileSynced {
            space_id: space,
            made,
            shared: 0,
            removed: 0,
        });
    }
    let res = s.members(&space).await.map_err(|x| engine(&x))?;
    let has: BTreeSet<String> = res
        .members
        .iter()
        .chain(&res.invited)
        .map(|p| p.user.id.clone())
        .collect();
    let mut shared = 0;
    let mut waiting = false;
    for user in named.values().filter(|u| !has.contains(&u.id)) {
        if !profile_key_settled(e, &space)
            .await
            .map_err(|x| engine(&x))?
        {
            waiting = true;
            break;
        }
        let sealed = seal_space_key(e, &space, user, &Obj::new())
            .await
            .map_err(|x| sharing_failure(&x))?;
        let body = json!({ "to": user.id, "kind": "profile", "sealed": sealed });
        let path = format!("/spaces/{}/shares", enc(&space));
        s.api.ok(Method::Post, &path, Some(&body)).await?;
        shared += 1;
    }
    // No shared list with them any more: they don't get updates. Not while a list's people are
    // unknown; the next run, which doesn't count this one as done, takes them out then.
    let mut removed = 0;
    if !unknown {
        for id in &has {
            if *id != s.me && !people.contains(id) {
                s.remove_member(&space, id).await.map_err(|x| engine(&x))?;
                removed += 1;
            }
        }
        if !waiting {
            sent.borrow_mut().to = Some(to);
        }
    }
    Ok(Outcome::ProfileSynced {
        space_id: space,
        made,
        shared,
        removed,
    })
}

/// `MAX_AVATAR_LENGTH` (schema.ts): the longest picture a profile takes.
pub(crate) const MAX_AVATAR_LENGTH: usize = 90_000;

/// Whether `url` is a picture a profile takes: an image's `data:` URL, no longer than
/// [`MAX_AVATAR_LENGTH`] (`avatar.ts` `shrinkAvatar` makes them so).
pub(crate) fn is_avatar(url: &str) -> bool {
    url.starts_with("data:image/") && url.len() <= MAX_AVATAR_LENGTH
}

/// `keep(avatar)` (ProfileSettings.svelte): the user's own picture kept in their settings
/// (`ownAvatar`, only theirs), unless it's there already.
///
/// # Errors
/// The engine's.
pub(crate) async fn keep_avatar(s: &CoreSharer, avatar: &str) -> Result<(), Failure> {
    let kept = own_avatar(&s.engine).await.map_err(|x| engine(&x))?;
    if kept.as_str() == Some(avatar) {
        return Ok(());
    }
    let mut changes = Obj::new();
    changes.insert("ownAvatar".into(), json!(avatar));
    update_settings(&s.engine, &changes)
        .await
        .map_err(|x| engine(&x))
}
