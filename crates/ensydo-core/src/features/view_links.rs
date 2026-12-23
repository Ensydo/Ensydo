//! A list's live read-only link (feature `share.view-link`, docs/architecture/sharing.md,
//! "Links"): "Anyone with the link" in the share sheet. Mirrors the web's `view-link.ts` and
//! `ShareLink.svelte`, `packages/client`'s `viewLinksApi` for the server calls, on the kernel's
//! `view_links.rs`, which does the work (DR-2): [`create_view_link`], [`set_view_link_expiry`],
//! [`set_view_link_layout`], [`turn_off_view_link`]; and after each sync
//! [`ensydo_kernel::view_links::maintain_view_links`], a step of the sharing housekeeping
//! ([`crate::features::sharing::Event::Refresh`]), which seals a link again when the list's key
//! or people changed.
//!
//! Like the sharing flows these are futures on the core's executor that need the open engine: a
//! flow fails with `not_open` when there is none. The changes hold the sharing housekeeping's
//! lock, so a link isn't turned off while the housekeeping seals it again. Each event ends with
//! one notification, [`ViewLinksOp::Done`], holding its [`Outcome`]. The share link's screen
//! ([`crate::screens::share_link`]) asks [`Event::Load`] itself while it's shown, and again after
//! each change and sync.
//!
//! **The address holds the secret that opens the list:** it's a [`Sensitive`], never in a
//! `Debug` nor among the screens kept for the next start.

use std::rc::Rc;

use ensydo_kernel::agents::get_agent;
use ensydo_kernel::keys::record_ids;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::nesting::{Sharer as _, rotate_list_key};
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::sharing::SharingError;
use ensydo_kernel::sync::engine::{EngineError, SyncEngine};
use ensydo_kernel::sync::storage::StorageAdapter as _;
use ensydo_kernel::sync::transport::{Method, encode_uri_component as enc};
use ensydo_kernel::view_links::{
    LinkSharer, ViewLinkCreate, ViewLinkUpdate, create_view_link, set_view_link_expiry,
    set_view_link_layout, turn_off_view_link, view_link_of, view_link_url,
};
use ensydo_types::protocol::{SpaceKind, SpaceRole};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::account::Sensitive;
use crate::features::account::api::Failure;
use crate::features::sharing::{self, sharer::CoreSharer};
use crate::features::sync::Host;
use crate::features::sync::host::{HostShell, HostStorage, HostTransport};

/// How the link shows the list.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LinkLayout {
    /// As a list.
    List,
    /// As a board.
    Board,
}

impl LinkLayout {
    const fn name(self) -> &'static str {
        match self {
            Self::List => "list",
            Self::Board => "board",
        }
    }

    fn of(name: Option<&Value>) -> Option<Self> {
        match name?.as_str()? {
            "list" => Some(Self::List),
            "board" => Some(Self::Board),
            _ => None,
        }
    }
}

/// What the shell asks. Each carries the time (ms) and the list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// Reads the list's link: [`Outcome::Link`]. The core sends it itself for the screen.
    Load {
        /// The time.
        now: i64,
        /// The list.
        list: String,
        /// The screen's ask, given back in [`Call::ask`] (the core's own).
        #[serde(default)]
        ask: Option<u32>,
    },
    /// The owner makes the list's link: syncs first (the list must be on the server).
    /// [`Outcome::Link`] holds its address, to copy right away. A list that has one already ends
    /// with `exists`.
    Create {
        /// The time.
        now: i64,
        /// The list.
        list: String,
        /// How many days it works (the web offers 1, 7 and 30, 30 chosen); none: until turned
        /// off.
        #[serde(default)]
        expires_in_days: Option<u32>,
        /// How it shows the list (as the owner sees it now, unless they pick).
        layout: LinkLayout,
    },
    /// The owner changes how long the link works, from now on.
    SetExpiry {
        /// The time.
        now: i64,
        /// The list.
        list: String,
        /// As [`Event::Create`]'s.
        #[serde(default)]
        expires_in_days: Option<u32>,
    },
    /// The owner changes how the link shows the list (open pages switch).
    SetLayout {
        /// The time.
        now: i64,
        /// The list.
        list: String,
        /// How.
        layout: LinkLayout,
    },
    /// The owner turns the link off: it stops working at once, and the list gets a new key. Ask
    /// first.
    TurnOff {
        /// The time.
        now: i64,
        /// The list.
        list: String,
    },
}

impl Event {
    fn now(&self) -> i64 {
        match self {
            Self::Load { now, .. }
            | Self::Create { now, .. }
            | Self::SetExpiry { now, .. }
            | Self::SetLayout { now, .. }
            | Self::TurnOff { now, .. } => *now,
        }
    }

    fn call(&self) -> Call {
        let (call, list, ask) = match self {
            Self::Load { list, ask, .. } => (CallKind::Load, list, *ask),
            Self::Create { list, .. } => (CallKind::Create, list, None),
            Self::SetExpiry { list, .. } => (CallKind::SetExpiry, list, None),
            Self::SetLayout { list, .. } => (CallKind::SetLayout, list, None),
            Self::TurnOff { list, .. } => (CallKind::TurnOff, list, None),
        };
        Call {
            call,
            list: list.clone(),
            ask,
        }
    }
}

/// Which event a [`ViewLinksOp::Done`] is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CallKind {
    /// [`Event::Load`]
    Load,
    /// [`Event::Create`]
    Create,
    /// [`Event::SetExpiry`]
    SetExpiry,
    /// [`Event::SetLayout`]
    SetLayout,
    /// [`Event::TurnOff`]
    TurnOff,
}

/// Which event a [`ViewLinksOp::Done`] is for, and its list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Call {
    /// The event.
    pub call: CallKind,
    /// The list.
    pub list: String,
    /// [`Event::Load`]'s `ask`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ask: Option<u32>,
}

/// A list's link.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Link {
    /// There is one, and it works.
    pub on: bool,
    /// Its address, for its owner to copy: none for an editor, and until the device that made it
    /// synced.
    pub url: Option<Sensitive>,
    /// When it stops working (ISO); none: until it's turned off.
    pub expires_at: Option<String>,
    /// How often it was opened: only the owner is told, and only by the server.
    pub opens: Option<u32>,
    /// When it was opened last (ISO), likewise.
    pub last_opened_at: Option<String>,
    /// How it shows the list, as its owner picked (the owner's devices know).
    pub layout: Option<LinkLayout>,
}

/// How a view link flow ended.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "outcome",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Outcome {
    /// The link as it is now. After a change, how often it was opened isn't known (the screen
    /// asks for it).
    Link {
        /// The link.
        link: Link,
    },
    /// It failed. Codes of its own: `not_open`, `no_server` (the screens weren't told the
    /// server's address), `no_link` (gone meanwhile), `not_owner`, `exists`, plus the server's.
    Failed(Failure),
}

/// The view links' notifications.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ViewLinksOp {
    /// An event's flow ended.
    Done {
        /// The event.
        call: Call,
        /// How.
        result: Outcome,
    },
}

/// Handles an event: starts its flow on the host's executor, behind an `Open` in progress, and
/// runs it as far as it goes. `server`: the server's address, which the link is on.
pub fn update(
    sharing: &sharing::State,
    server: Option<&str>,
    host: &mut Host,
    event: Event,
    fx: &mut Effects<'_>,
) {
    host.set_now(event.now());
    let call = event.call();
    let server = server.map(str::to_owned);
    let bridge = host.bridge();
    let flows = sharing.flows();
    host.spawn_with_engine(move |engine| async move {
        let result = match engine {
            None => Outcome::Failed(Failure::code("not_open")),
            Some(engine) => {
                let s = flows.sharer(Rc::clone(&engine), &bridge);
                let result = async {
                    if let Event::Create { list, .. } = &event {
                        on_server(&engine, list)
                            .await
                            .map_err(|e| Failure::from_engine(&e))?;
                    }
                    let _held = if matches!(event, Event::Load { .. }) {
                        None
                    } else {
                        Some(flows.hold().await)
                    };
                    run(&s, server.as_deref(), event).await
                }
                .await
                .map_or_else(Outcome::Failed, |link| Outcome::Link { link });
                for message in s.api.warnings.take() {
                    bridge.tell(Effect::Sharing(sharing::SharingOp::Warn { message }));
                }
                result
            }
        };
        // A change is in the user's own records: their other devices get it. A turn-off that
        // failed on the way may have written too.
        let changed = call.call != CallKind::Load;
        bridge.tell(Effect::ViewLinks(ViewLinksOp::Done { call, result }));
        if changed {
            bridge.tell(Effect::Sync(SyncOp::PushSoon));
        }
    });
    host.run_tasks(fx);
}

/// Syncs, so the list is on the server and the spaces stored say whose it is: a list this sync
/// was the first to push is in them only after one more, and the kernel would take it for someone
/// else's.
async fn on_server(
    engine: &SyncEngine<HostStorage, HostTransport, HostShell>,
    list: &str,
) -> Result<(), EngineError> {
    engine.sync().await?;
    if !engine.spaces().await?.iter().any(|s| s.id == list) {
        engine.sync().await?;
    }
    Ok(())
}

/// `expiresAt` (`link-labels.ts`): `days` from `now`, or never.
fn expiry(now: i64, days: Option<u32>) -> Result<Option<String>, Failure> {
    let Some(days) = days else { return Ok(None) };
    #[expect(clippy::cast_precision_loss, reason = "times in ms are far below 2^52")]
    let at = (now + i64::from(days) * 86_400_000) as f64;
    iso_string(at).map(Some).map_err(|e| link_failure(&e))
}

/// A kernel flow's failure, its own refusals as codes.
fn link_failure(err: &EngineError) -> Failure {
    if let EngineError::Other(message) = err {
        match message.as_str() {
            "The list has no link" => return Failure::code("no_link"),
            "Only the owner makes a link to the list" => return Failure::code("not_owner"),
            _ => {}
        }
    }
    Failure::from_engine(err)
}

async fn run(s: &CoreSharer, server: Option<&str>, event: Event) -> Result<Link, Failure> {
    let fail = |e: EngineError| link_failure(&e);
    let list = match event {
        Event::Load { list, .. } => return load(s, server, &list).await,
        Event::Create {
            now,
            list,
            expires_in_days,
            layout,
        } => {
            // Without it there would be a link nobody can copy.
            if server.is_none() {
                return Err(Failure::code("no_server"));
            }
            let expires_at = expiry(now, expires_in_days)?;
            create_view_link(s, &list, expires_at, Some(layout.name().to_owned()))
                .await
                .map_err(fail)?;
            list
        }
        Event::SetExpiry {
            now,
            list,
            expires_in_days,
        } => {
            let expires_at = expiry(now, expires_in_days)?;
            set_view_link_expiry(s, &list, expires_at)
                .await
                .map_err(fail)?;
            list
        }
        Event::SetLayout { list, layout, .. } => {
            set_view_link_layout(s, &list, layout.name())
                .await
                .map_err(fail)?;
            list
        }
        Event::TurnOff { list, .. } => {
            turn_off_view_link(s, &list).await.map_err(fail)?;
            list
        }
    };
    kept(s, server, &list).await
}

/// The link as this user's devices keep it.
async fn kept(s: &CoreSharer, server: Option<&str>, list: &str) -> Result<Link, Failure> {
    let record = view_link_of(&s.engine, list)
        .await
        .map_err(|e| link_failure(&e))?;
    let Some(r) = record.filter(|r| r.get("off").and_then(Value::as_bool) != Some(true)) else {
        return Ok(Link::default());
    };
    let text = |key: &str| r.get(key).and_then(Value::as_str).filter(|v| !v.is_empty());
    let url = match (server, text("token"), text("secret")) {
        (Some(server), Some(token), Some(secret)) => {
            Some(Sensitive::from(view_link_url(server, token, secret)))
        }
        _ => None,
    };
    Ok(Link {
        on: true,
        url,
        expires_at: text("expiresAt").map(str::to_owned),
        opens: None,
        last_opened_at: None,
        layout: LinkLayout::of(r.get("layout")),
    })
}

/// `ShareLink.svelte` `load()`: whether there is a link is the server's word; its address and
/// layout are on its owner's devices. Someone else asks only when the last pull said there's one.
async fn load(s: &CoreSharer, server: Option<&str>, list: &str) -> Result<Link, Failure> {
    let spaces = s.engine.spaces().await.map_err(|e| link_failure(&e))?;
    let Some(space) = spaces.iter().find(|x| x.id == list) else {
        return Ok(Link::default());
    };
    let owner = space.role == SpaceRole::Owner;
    if !owner && space.link.is_none() {
        return Ok(Link::default());
    }
    let Some(info) = info(s, list).await.map_err(|e| link_failure(&e))? else {
        return Ok(Link::default());
    };
    let text = |key: &str| info.get(key).and_then(Value::as_str).map(str::to_owned);
    let mine = if owner {
        kept(s, server, list).await?
    } else {
        Link::default()
    };
    Ok(Link {
        on: true,
        expires_at: text("expiresAt"),
        opens: info
            .get("opens")
            .and_then(Value::as_u64)
            .map(|n| u32::try_from(n).unwrap_or(u32::MAX)),
        last_opened_at: text("lastOpenedAt"),
        ..mine
    })
}

/// `GET /spaces/:id/link`: the server's word on the link; `None` when it has none. A list the
/// server doesn't know yet has none either; anything it didn't clearly say is a failure, never
/// "none" (the housekeeping drops the secret and makes a new key for a link that's gone).
async fn info(s: &CoreSharer, list: &str) -> Result<Option<Obj>, EngineError> {
    let (status, json) = get_link(s, list).await?;
    match (status, json.get("link")) {
        (200..300, Some(Value::Object(link))) => Ok(Some(link.clone())),
        (200..300, Some(Value::Null)) | (404, _) => Ok(None),
        (200..300, _) => Err(Failure::code("bad_answer").into_engine()),
        _ => Err(Failure::of(status, &json).into_engine()),
    }
}

async fn get_link(s: &CoreSharer, list: &str) -> Result<(u16, Value), EngineError> {
    s.api
        .fetch(Method::Get, &link_path(list), None)
        .await
        .map_err(Failure::into_engine)
}

fn link_path(list: &str) -> String {
    format!("/spaces/{}/link", enc(list))
}

/// The fields of `user`'s profile, as far as this device has it: this user's own from the profile
/// space they own, someone else's from the one their contact names (`Profiles.of`).
async fn profile_of(s: &CoreSharer, user: &str) -> Result<Option<Obj>, EngineError> {
    let space = if user == s.me {
        s.engine
            .spaces()
            .await?
            .into_iter()
            .find(|x| x.kind == SpaceKind::Profile && x.role == SpaceRole::Owner)
            .map(|x| x.id)
    } else {
        let id = record_ids::contact(s.engine.id_key().await?.as_slice(), user)?;
        s.engine
            .personal_record(&id)
            .await?
            .and_then(|r| fields(r.payload, "contact"))
            .and_then(|f| f.get("profile")?.as_str().map(str::to_owned))
    };
    let Some(space) = space else { return Ok(None) };
    let record = s.engine.storage.get(&space).await?;
    Ok(record
        .filter(|r| r.space_id == space)
        .and_then(|r| fields(r.payload, "profile")))
}

/// The fields of a payload of type `kind`.
fn fields(payload: Option<Obj>, kind: &str) -> Option<Obj> {
    let payload = payload.filter(|p| p.get("type").and_then(Value::as_str) == Some(kind))?;
    payload.get("fields")?.as_object().cloned()
}

impl LinkSharer for CoreSharer {
    type St = HostStorage;
    type T = HostTransport;
    type Sh = HostShell;

    fn engine(&self) -> &SyncEngine<HostStorage, HostTransport, HostShell> {
        &self.engine
    }

    fn me(&self) -> &str {
        &self.me
    }

    /// The web's `linkPeople`: this user and the list's members, by the names, letters and
    /// colours of their profiles (an own agent's by the name it was given), never an address.
    async fn people(&self, list_id: &str) -> Result<Vec<Obj>, EngineError> {
        let mut ids = vec![self.me.clone()];
        for p in self.members(list_id).await?.members {
            if !ids.contains(&p.user.id) {
                ids.push(p.user.id);
            }
        }
        let mut out = Vec::with_capacity(ids.len());
        for id in ids {
            let profile = profile_of(self, &id).await?.unwrap_or_default();
            let mut person = Obj::new();
            for key in ["name", "initials", "color"] {
                if let Some(v) = profile.get(key).filter(|v| v.is_string()) {
                    person.insert(key.to_owned(), v.clone());
                }
            }
            let named = person.get("name").and_then(Value::as_str) != Some("");
            if !(named && person.contains_key("name"))
                && let Some(agent) = get_agent(&self.engine, &id).await?
            {
                person.insert("name".to_owned(), json!(agent.name));
            }
            person.insert("id".to_owned(), json!(id));
            out.push(person);
        }
        Ok(out)
    }

    async fn link_exists(&self, space_id: &str) -> Result<bool, EngineError> {
        let (status, json) = get_link(self, space_id).await?;
        // Only a clear "none" counts as one: the caller then makes a new key.
        match (status, json.get("link")) {
            (200..300, Some(Value::Object(_))) => Ok(true),
            (200..300, Some(Value::Null)) => Ok(false),
            (200..300, _) => Err(Failure::code("bad_answer").into_engine()),
            _ => Err(Failure::of(status, &json).into_engine()),
        }
    }

    async fn create_link(&self, space_id: &str, req: &ViewLinkCreate) -> Result<(), EngineError> {
        let body = json!({
            "id": req.id,
            "token": req.token,
            "sealed": req.sealed,
            "expiresAt": req.expires_at,
        });
        self.api
            .ok(Method::Post, &link_path(space_id), Some(&body))
            .await
            .map(drop)
            .map_err(Failure::into_engine)
    }

    async fn update_link(&self, space_id: &str, req: &ViewLinkUpdate) -> Result<bool, EngineError> {
        let mut body = Obj::new();
        if let Some(sealed) = &req.sealed {
            body.insert("sealed".into(), json!(sealed));
        }
        if let Some(expires_at) = &req.expires_at {
            body.insert("expiresAt".into(), json!(expires_at));
        }
        let (status, json) = self
            .api
            .fetch(
                Method::Put,
                &link_path(space_id),
                Some(&Value::Object(body)),
            )
            .await
            .map_err(Failure::into_engine)?;
        match status {
            200..300 => Ok(true),
            404 => Ok(false),
            _ => Err(Failure::of(status, &json).into_engine()),
        }
    }

    async fn remove_link(&self, space_id: &str) -> Result<(), EngineError> {
        let (status, json) = self
            .api
            .fetch(Method::Delete, &link_path(space_id), None)
            .await
            .map_err(Failure::into_engine)?;
        match status {
            200..300 | 404 => Ok(()),
            _ => Err(Failure::of(status, &json).into_engine()),
        }
    }

    async fn rotate_list_key(&self, list_id: &str) -> Result<(), EngineError> {
        rotate_list_key(self, list_id).await.map_err(|e| match e {
            SharingError::Engine(e) => e,
            other => sharing::sharing_failure(&other).into_engine(),
        })
    }
}
