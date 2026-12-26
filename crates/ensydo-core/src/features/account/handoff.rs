//! Signing the app in with the browser's session ("Continue with the browser"; docs/architecture/
//! auth.md, "The app from the browser"): the app's half, the web's `startHandoff` and
//! `finishLogin` (`apps/web/src/lib/native/login.ts`). The browser's half is the web app's
//! `/app-signin` (`apps/web/src/lib/app-handoff.ts`), unchanged.
//!
//! [`ask`] makes a fresh login secret and device link key and gives the shell the `/app-signin`
//! address for the system browser, with the secret's hash, the login's state and the key's public
//! half in the fragment (neither reaches the server). The secret and the key's secret half stay
//! here, never in the model or the shell. The browser, signed in and unlocked there, sends the app
//! back with a one-time code and a device link; [`finish`] trades the code with the secret for a
//! session of the app's own, and opens the master key the browser sealed to the key for that link.

use ensydo_kernel::encoding::to_base64_url;
use ensydo_kernel::ids::app_login_secret;
use ensydo_kernel::keys::derive_identity;
use ensydo_kernel::pq::{KemKeyPair, new_device_link_key, open_from_device};
use ensydo_kernel::random::Random as _;
use ensydo_kernel::sync::transport::{Method, encode_uri_component};
use serde_json::{Value, json};
use url::Url;
use zeroize::Zeroizing;

use super::api::Failure;
use super::{Ctx, Outcome, Sensitive, keep_master_key, key_failure};

/// The browser's page that asks to sign the app in (`HANDOFF_PATH`).
const HANDOFF_PATH: &str = "/app-signin";
/// The redirect without App Links: the app's private-use scheme (`APP_CALLBACK` in the server's
/// routes/auth.rs).
const CALLBACK_SCHEME: &str = "com.ensydo.app";
const CALLBACK_HOST: &str = "auth";
/// The redirect as an App Link on the server's own host (`APP_LINK_CALLBACK`).
const LINK_CALLBACK: &str = "/api/auth/app-callback";

/// The app the server's links and sign-ins belong to (`ANDROID_PACKAGE` in the server's
/// routes/auth.rs): the Capacitor app's ID, which the native app takes over at the switch.
pub const ANDROID_PACKAGE: &str = "com.ensydo.app";

/// The sign-in this app started in the browser, until its redirect comes back. Never in `Debug`.
pub(super) struct Asked {
    /// The server's origin the browser was sent to: an App Link redirect must be on it.
    origin: String,
    verifier: Zeroizing<String>,
    state: String,
    key: KemKeyPair,
}

/// Whether `url` is a sign-in's redirect back into the app (the web's `isLoginRedirect`, the
/// desktop app's loopback aside): `com.ensydo.app://auth?…`, or the App Link
/// `https://<server>/api/auth/app-callback?…`. Pure: the shell routes the link with it.
#[must_use]
pub fn login_redirect(url: &str) -> bool {
    let Ok(u) = Url::parse(url) else {
        return false;
    };
    match u.scheme() {
        CALLBACK_SCHEME => u.host_str() == Some(CALLBACK_HOST) && u.port().is_none(),
        "https" => u.path() == LINK_CALLBACK,
        _ => false,
    }
}

/// [`super::Event::StartHandoff`]: a new sign-in through the browser on `server` (its origin);
/// one asked before is dropped. [`Outcome::HandoffAsked`] with the page for the system browser.
///
/// Installed as [`ANDROID_PACKAGE`] (`package`), the app comes back as the Capacitor app does: by
/// the App Link where the server has it verified, else by the scheme. Under any other ID its links
/// aren't verified, and the page asks (`t=native`) for an intent bound to the native app's own ID.
pub(super) fn ask(ctx: &mut Ctx, server: &str, package: &str) -> Result<Outcome, Failure> {
    let origin = Url::parse(server.trim())
        .ok()
        .filter(|u| matches!(u.scheme(), "https" | "http") && u.host().is_some())
        .map(|u| u.origin().ascii_serialization())
        .ok_or_else(|| Failure::code("bad_server"))?;
    let (verifier, challenge) = app_login_secret(&mut ctx.rng);
    let key = new_device_link_key(&mut ctx.rng).map_err(|e| key_failure(&e))?;
    let state = to_base64_url(&ctx.rng.array::<16>());
    let mut hash = url::form_urlencoded::Serializer::new(String::new());
    hash.append_pair("c", &challenge)
        .append_pair("s", &state)
        .append_pair("k", &key.public_key);
    if package != ANDROID_PACKAGE {
        hash.append_pair("t", "native");
    }
    let hash = hash.finish();
    let url = format!("{origin}{HANDOFF_PATH}#{hash}");
    *ctx.handoff.borrow_mut() = Some(Asked {
        origin: origin.clone(),
        verifier: Zeroizing::new(verifier),
        state,
        key,
    });
    Ok(Outcome::HandoffAsked {
        url: Sensitive::from(url),
    })
}

/// The first value of `key` in the redirect's query, when it isn't empty.
fn param(u: &Url, key: &str) -> Option<String> {
    u.query_pairs()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.into_owned())
        .filter(|v| !v.is_empty())
}

/// [`super::Event::FinishHandoff`]: the redirect the browser sent the app back with. One for
/// another sign-in than the one asked (`other_login`) leaves it waiting; else it's used up:
/// signed in and unlocked ([`Outcome::HandedOver`]), or the login's error. Without the master key
/// (the browser couldn't seal it, or it isn't this account's) the new session ends again and
/// `handoff_no_key` says so: the app has no locked state to wait in.
pub(super) async fn finish(ctx: &mut Ctx, url: &str) -> Result<Outcome, Failure> {
    let Some(asked) = ctx.handoff.borrow_mut().take() else {
        return Err(Failure::code("no_sign_in"));
    };
    let redirect = Url::parse(url)
        .ok()
        .filter(|_| login_redirect(url))
        // An App Link only from the server this sign-in went to (the scheme names none).
        .filter(|u| u.scheme() != "https" || u.origin().ascii_serialization() == asked.origin)
        .filter(|u| param(u, "state").as_deref() == Some(asked.state.as_str()));
    let Some(redirect) = redirect else {
        *ctx.handoff.borrow_mut() = Some(asked);
        return Err(Failure::code("other_login"));
    };
    // Without a code the sign-in failed: the server names no reason any more (`login_error` was
    // single sign-on's), and a redirect's word isn't shown as if it were one of ours.
    let Some(code) = param(&redirect, "code") else {
        return Err(Failure::code("failed"));
    };
    let body = json!({ "code": code, "verifier": asked.verifier.as_str() });
    let (status, json) = ctx
        .api
        .fetch(Method::Post, "/auth/app-token", Some(&body))
        .await?;
    if !(200..300).contains(&status) {
        return Err(Failure::code("expired"));
    }
    let Some(token) = json.get("token").and_then(Value::as_str) else {
        return Err(Failure::code("bad_answer"));
    };
    let token = Sensitive::from(token);
    ctx.api.sign_in(token.expose());
    match signed_in(ctx, &asked, param(&redirect, "link").as_deref()).await {
        Ok((user_id, email)) => Ok(Outcome::HandedOver {
            user_id,
            token,
            email,
        }),
        Err(failure) => {
            // The server made a session this device won't use: end it rather than leave it.
            if let Err(e) = ctx.api.ok(Method::Post, "/auth/logout", None).await {
                ctx.api
                    .warnings
                    .borrow_mut()
                    .push(format!("logout: {}", e.code));
            }
            Err(failure)
        }
    }
}

/// The signed-in part: the user, the master key from the browser's link, the device binding.
async fn signed_in(
    ctx: &mut Ctx,
    asked: &Asked,
    link: Option<&str>,
) -> Result<(String, String), Failure> {
    let me = ctx.api.ok(Method::Get, "/me", None).await?;
    let field = |name: &str| {
        me.get(name)
            .and_then(Value::as_str)
            .map(str::to_owned)
            .ok_or_else(|| Failure::code("bad_answer"))
    };
    let (user_id, email) = (field("id")?, field("email")?);
    super::refuse_bound(ctx, &user_id).await?;
    let master_key = match link {
        Some(id) => handed_key(ctx, id, &asked.key).await?,
        None => None,
    };
    let Some(master_key) = master_key else {
        return Err(Failure::code("handoff_no_key"));
    };
    ensydo_kernel::account::bind_device(&mut ctx.rng, &ctx.meta, &ctx.api, &user_id, &master_key)
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    keep_master_key(ctx, &master_key)?;
    Ok((user_id, email))
}

/// The master key the browser sealed to this sign-in's key for link `id` (`fetchHandedKey`), or
/// `None` when it isn't there or isn't this account's (its sharing key must be the one the link
/// names, when the account has one). Fetching the link uses it up.
async fn handed_key(
    ctx: &Ctx,
    id: &str,
    key: &KemKeyPair,
) -> Result<Option<Zeroizing<Vec<u8>>>, Failure> {
    let path = format!("/links/{}", encode_uri_component(id));
    let (status, json) = ctx.api.fetch(Method::Get, &path, None).await?;
    if !(200..300).contains(&status) {
        return Ok(None);
    }
    let Some(sealed) = json.get("sealed").and_then(Value::as_str) else {
        return Ok(None);
    };
    let Ok(master_key) =
        open_from_device(sealed, id, &key.public_key, key.secret_key.as_slice(), None)
    else {
        return Ok(None);
    };
    // An account that never registered its identity (it never shared) has none to check, as
    // the other device's link ([`super::device_link`]) and a passkey's sign-in
    // ([`super::passkeys`]) take it. Without it the key is still the account's: `/links/:id`
    // answers only the session's own user, whose browser made the link with its session, and
    // sealed to `k`, which only ever went in the page's fragment (never to the server), so no one
    // else can have sealed what opens here.
    if let Some(identity) = json.get("identity").and_then(Value::as_str) {
        let derived = derive_identity(master_key.as_slice()).map_err(|e| key_failure(&e))?;
        if derived.public_key != identity {
            return Ok(None);
        }
    }
    Ok(Some(master_key))
}
