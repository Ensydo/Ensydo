//! Adding a device from an unlocked one (`apps/web/src/lib/device-link.ts`, docs/crypto.md
//! "Device link v3"), both ends. The new device posts a one-time X-Wing key, and its link
//! `<server>/link#<id>.<key hash>.<secret>` goes to the unlocked device (a QR code, or the link
//! itself); that device fetches the key, checks it against the hash and seals the master key to it
//! and the secret, which never reaches the server (a URL's fragment). Here the new device is a
//! sign-in waiting for its recovery key (the only locked state the native app has), so the
//! session the link needs is that sign-in's.

use ensydo_kernel::keys::{KeyError, derive_identity};
use ensydo_kernel::pq::{
    KemKeyPair, device_link_key_hash, device_link_secret, new_device_link_key, open_from_device,
    seal_for_device,
};
use ensydo_kernel::sync::transport::{Method, encode_uri_component};
use serde_json::{Value, json};
use zeroize::Zeroizing;

use super::api::Failure;
use super::recover::{Waiting, finish, put_back, take};
use super::{Ctx, Outcome, Password, Sensitive, key_failure};

/// The link this device asked with: the id the server gave, the key pair, the QR code's secret.
pub(super) struct Asked {
    id: String,
    key: KemKeyPair,
    secret: Zeroizing<String>,
}

fn link_path(id: &str) -> String {
    format!("/links/{}", encode_uri_component(id))
}

/// [`super::Event::ApproveLink`] (`approveLink`): the master key goes to the device that showed
/// the link, sealed to its key as the server has it, checked against the link's hash first. False
/// when the link is gone, or the server's key isn't the one in the link: then the master key goes
/// nowhere. `locked` without the master key.
pub(super) async fn approve(
    ctx: &mut Ctx,
    id: &str,
    key_hash: &str,
    secret: Option<&Password>,
) -> Result<Outcome, Failure> {
    let Some(master_key) = ctx.master_key.borrow().clone() else {
        return Err(Failure::code("locked"));
    };
    let gone = Outcome::LinkApproved { approved: false };
    let (status, json) = ctx
        .api
        .fetch(Method::Get, &format!("{}/key", link_path(id)), None)
        .await?;
    if status == 404 {
        return Ok(gone);
    }
    if !(200..300).contains(&status) {
        return Err(Failure::of(status, &json));
    }
    let Some(public_key) = json.get("publicKey").and_then(Value::as_str) else {
        return Err(Failure::code("bad_answer"));
    };
    let sealed = match seal_for_device(
        &mut ctx.rng,
        master_key.as_slice(),
        id,
        public_key,
        Some(key_hash),
        secret.map(|s| s.0.as_str()),
    ) {
        Ok(sealed) => sealed,
        // Not the key in the link: the master key goes nowhere.
        Err(KeyError::WrongDeviceLink) => return Ok(gone),
        Err(e) => return Err(key_failure(&e)),
    };
    let body = json!({ "sealed": sealed });
    let (status, json) = ctx
        .api
        .fetch(Method::Put, &link_path(id), Some(&body))
        .await?;
    match status {
        200..300 => Ok(Outcome::LinkApproved { approved: true }),
        404 | 409 => Ok(gone),
        _ => Err(Failure::of(status, &json)),
    }
}

/// Whether a link's server is the account's: the same origin (scheme, host and port, as the URL
/// parser reads them: case, a default port and a trailing `/` aside; a user name before `@` isn't
/// the host). Anything that doesn't parse to an origin with a host is another server.
#[cfg(feature = "screens")]
#[must_use]
pub fn same_server(link: &str, home: &str) -> bool {
    let origin = |s: &str| {
        let origin = url::Url::parse(s.trim()).ok()?.origin();
        origin.is_tuple().then(|| origin.ascii_serialization())
    };
    matches!((origin(link), origin(home)), (Some(a), Some(b)) if a == b)
}

/// [`super::Event::AskLink`] (`openLink`): a new one-time key posted, and the link for the
/// unlocked device, on `server` (the shell's, which this sign-in went to). A link asked before
/// goes. A master key another device sent, kept while the sign-in couldn't end with it, is tried
/// first: the sign-in may end here, with no new link.
pub(super) async fn ask(ctx: &mut Ctx, server: &str) -> Result<Outcome, Failure> {
    let Some(mut waiting) = take(ctx) else {
        return Err(Failure::code("no_sign_in"));
    };
    if let Some(master_key) = waiting.opened.take() {
        match finish(ctx, &waiting, &master_key, None).await {
            Ok(outcome) => {
                if let Some(asked) = waiting.asked.take() {
                    drop_asked(ctx, &asked).await;
                }
                return Ok(outcome);
            }
            Err(_) => waiting.opened = Some(master_key),
        }
    }
    if let Some(before) = waiting.asked.take() {
        drop_asked(ctx, &before).await;
    }
    let asked = new_link(ctx).await;
    let outcome = asked.map(|(asked, hash)| {
        let url = format!(
            "{}/link#{}.{hash}.{}",
            server.trim_end_matches('/'),
            asked.id,
            asked.secret.as_str()
        );
        waiting.asked = Some(asked);
        Outcome::LinkAsked {
            url: Sensitive::from(url),
        }
    });
    put_back(ctx, waiting);
    outcome
}

/// A one-time key and secret, the key posted: the link and its key's hash.
async fn new_link(ctx: &mut Ctx) -> Result<(Asked, String), Failure> {
    let key = new_device_link_key(&mut ctx.rng).map_err(|e| key_failure(&e))?;
    let secret = Zeroizing::new(device_link_secret(&mut ctx.rng));
    let hash = device_link_key_hash(&key.public_key).map_err(|e| key_failure(&e))?;
    let body = json!({ "publicKey": key.public_key });
    let json = ctx.api.ok(Method::Post, "/links", Some(&body)).await?;
    let Some(id) = json.get("id").and_then(Value::as_str).map(str::to_owned) else {
        return Err(Failure::code("bad_answer"));
    };
    Ok((Asked { id, key, secret }, hash))
}

/// [`super::Event::CheckLink`]: asks once whether the unlocked device answered (the shell asks
/// again every few seconds). Its master key, sealed with the link's secret, so it came from the
/// device that had the link, and whose sharing key is the account's, ends the sign-in as the
/// recovery key would (the password unlocks from then on, best effort). Else waiting, or expired
/// (the link is gone: no answer will come).
pub(super) async fn check(ctx: &mut Ctx) -> Result<Outcome, Failure> {
    let Some(mut waiting) = take(ctx) else {
        return Err(Failure::code("no_sign_in"));
    };
    let sent = match waiting.opened.take() {
        Some(master_key) => Ok(Some(master_key)),
        None => opened(ctx, &mut waiting).await,
    };
    let result = match sent {
        Ok(Some(master_key)) => {
            let ended = finish(ctx, &waiting, &master_key, None).await;
            // The link is used up: its key is kept for the next try.
            if ended.is_err() {
                waiting.opened = Some(master_key);
            }
            ended
        }
        Ok(None) => Ok(Outcome::LinkWaiting {
            expired: waiting.asked.is_none(),
        }),
        Err(failure) => Err(failure),
    };
    if !matches!(result, Ok(Outcome::SignedIn { .. })) {
        put_back(ctx, waiting);
    }
    result
}

/// The master key the other device sent, or `None` while it hasn't (the link stays) or once the
/// link is gone (it's dropped).
async fn opened(
    ctx: &mut Ctx,
    waiting: &mut Waiting,
) -> Result<Option<Zeroizing<Vec<u8>>>, Failure> {
    let Some(asked) = &waiting.asked else {
        return Ok(None);
    };
    let (status, json) = ctx
        .api
        .fetch(Method::Get, &link_path(&asked.id), None)
        .await?;
    if status == 404 {
        waiting.asked = None;
        return Ok(None);
    }
    if !(200..300).contains(&status) {
        return Err(Failure::of(status, &json));
    }
    let Some(sealed) = json.get("sealed").and_then(Value::as_str) else {
        return Ok(None);
    };
    // The server deleted the link as it answered: whatever happens next, it's used up.
    let master_key = open_from_device(
        sealed,
        &asked.id,
        &asked.key.public_key,
        asked.key.secret_key.as_slice(),
        Some(asked.secret.as_str()),
    );
    waiting.asked = None;
    let master_key = master_key.map_err(|_| Failure::code("wrong_link"))?;
    // The sharing key derived from it must be the account's: else it isn't this account's key.
    if let Some(identity) = json.get("identity").and_then(Value::as_str) {
        let derived = derive_identity(master_key.as_slice()).map_err(|e| key_failure(&e))?;
        if derived.public_key != identity {
            return Err(Failure::code("wrong_link"));
        }
    }
    Ok(Some(master_key))
}

/// [`super::Event::DropLink`]: the link asked with goes (on the server too, best effort); the
/// sign-in keeps waiting, and stays where it is (only its link is taken out of it).
pub(super) async fn drop_link(ctx: &mut Ctx) -> Result<Outcome, Failure> {
    let taken = ctx
        .recover
        .borrow_mut()
        .as_mut()
        .and_then(|waiting| Some((waiting.asked.take()?, waiting.token.clone())));
    if let Some((asked, token)) = taken {
        ctx.api.sign_in(token.expose());
        drop_asked(ctx, &asked).await;
    }
    Ok(Outcome::LinkWaiting { expired: true })
}

/// Deletes a link this device asked with (a failure only warns: it expires on its own).
pub(super) async fn drop_asked(ctx: &Ctx, asked: &Asked) {
    if let Err(e) = ctx
        .api
        .ok(Method::Delete, &link_path(&asked.id), None)
        .await
    {
        ctx.api
            .warnings
            .borrow_mut()
            .push(format!("link: {}", e.code));
    }
}

/// A link to add a device with (`parseLink`): `<server>/link#<id>.<key hash>[.<secret>]`.
#[cfg(feature = "screens")]
#[derive(Clone, PartialEq, Eq)]
pub struct DeviceLink {
    /// The server's origin.
    pub server: String,
    /// The link's id.
    pub id: String,
    /// The hash of the new device's key.
    pub key_hash: String,
    /// The secret to seal with (none from builds before device link v3).
    pub secret: Option<String>,
}

#[cfg(feature = "screens")]
impl std::fmt::Debug for DeviceLink {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DeviceLink")
            .field("server", &self.server)
            .finish_non_exhaustive()
    }
}

/// `[\w-]{n}`: JavaScript's `\w` is ASCII letters, digits and `_`.
#[cfg(feature = "screens")]
fn word(part: &str, n: usize) -> bool {
    part.len() == n
        && part
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// The device link in `url` (the web's `parseLink`, on an https App Link): None for anything else.
#[cfg(feature = "screens")]
#[must_use]
pub fn device_link(url: &str) -> Option<DeviceLink> {
    let u = url::Url::parse(url).ok()?;
    if u.scheme() != "https" || u.path() != "/link" {
        return None;
    }
    let mut parts = u.fragment()?.split('.');
    let (id, key_hash) = (parts.next()?, parts.next()?);
    let secret = parts.next();
    if parts.next().is_some() || !word(id, 22) || !word(key_hash, 43) {
        return None;
    }
    if secret.is_some_and(|s| !word(s, 22)) {
        return None;
    }
    Some(DeviceLink {
        server: u.origin().ascii_serialization(),
        id: id.to_owned(),
        key_hash: key_hash.to_owned(),
        secret: secret.map(str::to_owned),
    })
}

/// What a scanned or pasted code is to this device ([`scan`]).
#[cfg(feature = "screens")]
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Scanned {
    /// A device link on this account's server: ask, then [`super::Event::ApproveLink`].
    Link(DeviceLink),
    /// A device link on another server (`host`, its origin without the scheme): its device can't
    /// be one of this account's, so it isn't asked about.
    OtherServer {
        /// The link's server, as people read it.
        host: String,
    },
    /// Not a device link at all.
    NotALink,
}

/// A code the unlocked device scanned with its camera or had pasted (the native app's own
/// scanner, for any server, App Links being only the default one's): the device link in it,
/// trimmed, if it points at `home`, the server this device's account is on. Pure and quick.
#[cfg(feature = "screens")]
#[must_use]
pub fn scan(text: &str, home: &str) -> Scanned {
    let Some(link) = device_link(text.trim()) else {
        return Scanned::NotALink;
    };
    if same_server(&link.server, home) {
        return Scanned::Link(link);
    }
    let host = link
        .server
        .split_once("://")
        .map_or(link.server.as_str(), |(_, host)| host)
        .to_owned();
    Scanned::OtherServer { host }
}
