//! The sharing flows of the core (invite, receive, accept, roles, remove, leave, …) against the
//! real server, two people on two phones. Needs `TEST_DATABASE_URL`; without it every test
//! passes doing nothing.
//!
//! The core can't make a list yet (a write makes tasks in the personal space), so Alice's list
//! and its first task are made by the kernel on her store before her core opens it, offline;
//! every sharing flow after that goes through the core.
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "tests: a panic fails the test"
)]

mod common;

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::sync::LazyLock;

use common::{Account, Clock, Fault, OsRandom, Phone, Server, open_store, random32, task};
use ensydo_core::features::account::Outcome as AccountOutcome;
use ensydo_core::features::account::Sensitive;
use ensydo_core::features::groups::{Event as GroupsEvent, Outcome as GroupsOutcome};
use ensydo_core::features::sharing::{Event as SharingEvent, KeyState, Member, Outcome, Role};
use ensydo_core::features::view_links::{
    CallKind, Event as LinkEvent, Link, LinkLayout, Outcome as LinkOutcome, ViewLinksOp,
};
use ensydo_core::screens::invitations::{GroupInvitationRow, InvitationsScreen, RequestRow};
use ensydo_core::screens::members::Fetch;
use ensydo_core::screens::share_link::ShareLinkScreen;
use ensydo_kernel::encoding::to_base64;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::random::Random;
use ensydo_kernel::repo::items::create_item;
use ensydo_kernel::repo::lists::create_list;
use ensydo_kernel::sync::engine::{Options, SyncEngine};
use ensydo_kernel::sync::shell::{Received, Shell, ShellError, SyncStatus};
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_kernel::sync::transport::{FileRef, FileTransport, Transport, TransportError};
use ensydo_kernel::view_links::{ViewLinkContent, open_view_link, view_link_secret};
use ensydo_server::auth::new_token;
use ensydo_store_sqlite::SqliteStore;
use ensydo_types::protocol::{
    ForgetRequest, ForgetResponse, PullResponse, PushRequest, PushResponse, SpaceRole,
};
use serde_json::{Value, json};

/// The test password: random for each run, never written in the source.
static PW: LazyLock<String> = LazyLock::new(|| format!("pw-{}", new_token()));

/// A transport that never reaches a server: the kernel makes Alice's list with it, offline.
struct Offline;

impl Transport for Offline {
    async fn pull(
        &self,
        _: &[(String, u64)],
        _: Option<&str>,
        _: &[String],
    ) -> Result<PullResponse, TransportError> {
        Err(TransportError::Network("offline".into()))
    }
    async fn push(&self, _: &PushRequest) -> Result<PushResponse, TransportError> {
        Err(TransportError::Network("offline".into()))
    }
    async fn forget(&self, _: &ForgetRequest) -> Option<Result<ForgetResponse, TransportError>> {
        None
    }
    type Files = Self;
    fn files(&self) -> Option<&Self> {
        None
    }
}

impl FileTransport for Offline {
    async fn copy(
        &self,
        _: &FileRef,
        _: &str,
        _: &str,
        _: Option<&str>,
    ) -> Result<(), TransportError> {
        Err(TransportError::Network("offline".into()))
    }
    async fn missing(&self, _: &[FileRef]) -> Option<Result<Vec<FileRef>, TransportError>> {
        None
    }
}

/// The shell of that engine.
struct Quiet {
    clock: Clock,
    warnings: RefCell<Vec<String>>,
}

impl Shell for Quiet {
    fn wall(&self) -> i64 {
        self.clock.tick()
    }
    fn fill_random(&self, dest: &mut [u8]) {
        OsRandom.fill(dest);
    }
    fn on_status(&self, _: SyncStatus, _: Option<&str>) {}
    fn on_received(&self, _: &[Received]) {}
    fn on_paused(&self, _: &[String]) {}
    fn on_full(&self, _: &[String]) {}
    fn warn(&self, message: &str) {
        self.warnings.borrow_mut().push(message.to_owned());
    }
    async fn before_merge(&self, _: i64) -> Result<(), ShellError> {
        Ok(())
    }
    async fn pause_for_page(&self) {}
}

fn obj(value: Value) -> Obj {
    match value {
        Value::Object(o) => o,
        _ => Obj::new(),
    }
}

fn email(name: &str) -> String {
    format!("{name}@example.test")
}

/// Signs `name` up through the core. Not opened yet.
fn sign_up(server: &Server, clock: &Clock, name: &str) -> Phone {
    let mut phone = Phone::new(clock, name);
    let out = phone.sign_up(server, &email(name), &PW);
    assert!(
        matches!(out, AccountOutcome::SignedIn { .. }),
        "{name} did not sign up"
    );
    phone
}

/// Opens the core's engine and registers the keys.
fn open(server: &Server, phone: &mut Phone) {
    assert_eq!(phone.open(server), None);
    let now = phone.now();
    let out = phone.sharing(server, &SharingEvent::RegisterIdentity { now });
    assert_eq!(out, Outcome::Registered);
}

/// A list with a task in it, made by the kernel on `phone`'s store (offline, before its core
/// opens): the list's id.
fn make_list(server: &Server, phone: &mut Phone, name: &str, task_id: &str, title: &str) -> String {
    let account = Account::of(&email(name), &PW, &phone.user_id);
    let (_, master) = server.log_in(&account);
    let store: SqliteStore = open_store(&phone.path, &phone.key);
    let shell = Quiet {
        clock: phone.clock.clone(),
        warnings: RefCell::new(Vec::new()),
    };
    let options = Options {
        user_id: phone.user_id.clone(),
        master_key: Some(master),
        history_hold_ms: None,
        via: None,
    };
    let list = server.rt.block_on(async {
        let engine = SyncEngine::create(store, Offline, shell, options)
            .await
            .unwrap();
        let list = create_list(
            &engine,
            &obj(
                json!({ "name": "Groceries", "order": "a0", "inbox": false, "forRoutine": false }),
            ),
            None,
        )
        .await
        .unwrap();
        create_item(
            &engine,
            &list,
            &obj(json!({ "title": title, "order": "a0" })),
            Some(task_id.to_owned()),
        )
        .await
        .unwrap();
        list
    });
    // The core reads the store as the kernel left it.
    phone.store = open_store(&phone.path, &phone.key);
    list
}

/// An area and a list of this user's own placed inside it (a `placement` record, as the
/// sidebar keeps an unshared list in an unshared area), made by the kernel on `phone`'s store
/// before its core opens: (area, list).
fn make_area_with_placed_list(server: &Server, phone: &mut Phone, name: &str) -> (String, String) {
    let account = Account::of(&email(name), &PW, &phone.user_id);
    let (_, master) = server.log_in(&account);
    let store: SqliteStore = open_store(&phone.path, &phone.key);
    let shell = Quiet {
        clock: phone.clock.clone(),
        warnings: RefCell::new(Vec::new()),
    };
    let options = Options {
        user_id: phone.user_id.clone(),
        master_key: Some(master),
        history_hold_ms: None,
        via: None,
    };
    let made = server.rt.block_on(async {
        let engine = SyncEngine::create(store, Offline, shell, options)
            .await
            .unwrap();
        let area = ensydo_kernel::nesting::create_area(
            &engine,
            &ensydo_kernel::nesting::AreaValues {
                name: "Work".into(),
                order: "a0".into(),
                icon: None,
                color: None,
            },
            None,
        )
        .await
        .unwrap();
        let list = create_list(
            &engine,
            &obj(json!({ "name": "Projects", "order": "a1", "inbox": false, "forRoutine": false })),
            None,
        )
        .await
        .unwrap();
        ensydo_kernel::sharing::set_placement(&engine, &list, Some(&area))
            .await
            .unwrap();
        (area, list)
    });
    phone.store = open_store(&phone.path, &phone.key);
    made
}

/// Inviting someone to an area shares the lists this user placed in it too (their `parent`
/// comes from the placement record, as in the web's view).
#[test]
fn inviting_to_an_area_shares_the_lists_placed_in_it() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let clock = Clock::new();
    let mut alice = sign_up(&server, &clock, "alice");
    let (area, list) = make_area_with_placed_list(&server, &mut alice, "alice");
    open(&server, &mut alice);
    assert_eq!(alice.sync(&server), None);
    let mut bob = sign_up(&server, &clock, "bob");
    open(&server, &mut bob);

    assert!(matches!(
        invite(&server, &mut alice, &area, "bob", None),
        Outcome::Invited { .. }
    ));
    for space in [&area, &list] {
        assert_eq!(
            server.count(&format!(
                "select count(*) from space_shares where to_user = '{}' and space_id = '{space}'",
                bob.user_id
            )),
            1,
            "an invitation to {space}"
        );
    }
}

/// Alice with a list and a task in it (synced), and Bob, both opened with their keys registered.
fn start(server: &Server) -> (Phone, Phone, String) {
    let clock = Clock::new();
    let mut alice = sign_up(server, &clock, "alice");
    let list = make_list(server, &mut alice, "alice", &task(1), "Milk");
    open(server, &mut alice);
    assert_eq!(alice.sync(server), None);
    let mut bob = sign_up(server, &clock, "bob");
    open(server, &mut bob);
    (alice, bob, list)
}

fn invite(server: &Server, alice: &mut Phone, list: &str, to: &str, role: Option<Role>) -> Outcome {
    let now = alice.now();
    alice.sharing(
        server,
        &SharingEvent::Invite {
            now,
            list: list.to_owned(),
            email: email(to),
            role,
            trusted_fingerprint: None,
        },
    )
}

fn members(server: &Server, phone: &mut Phone, list: &str) -> (Vec<Member>, Vec<Member>, usize) {
    let now = phone.now();
    match phone.sharing(
        server,
        &SharingEvent::Members {
            now,
            list: list.to_owned(),
        },
    ) {
        Outcome::Members {
            members,
            invited,
            pending,
        } => (members, invited, pending.len()),
        other => panic!("not members: {other:?}"),
    }
}

/// Bob's invitation, received.
fn invitation(server: &Server, bob: &mut Phone) -> ensydo_core::features::sharing::Invitation {
    let now = bob.now();
    match bob.sharing(server, &SharingEvent::ReceiveShares { now, ask: None }) {
        Outcome::Received {
            mut invitations, ..
        } => {
            assert_eq!(invitations.len(), 1, "{invitations:?}");
            invitations.remove(0)
        }
        other => panic!("not received: {other:?}"),
    }
}

fn accept(server: &Server, bob: &mut Phone, share_id: &str) -> Outcome {
    let now = bob.now();
    bob.sharing(
        server,
        &SharingEvent::Accept {
            now,
            share_id: share_id.to_owned(),
            verified: false,
            expected_fingerprint: None,
            space_id: None,
        },
    )
}

/// The highest version of the list's key this phone's store holds.
fn key_version(phone: &Phone, list: &str) -> u64 {
    phone
        .store
        .all()
        .unwrap()
        .into_iter()
        .filter_map(|r| r.payload)
        .filter(|p| p["type"] == "key" && p["spaceId"] == list)
        .filter_map(|p| p["version"].as_u64())
        .max()
        .unwrap_or(0)
}

fn role_of(people: &[Member], id: &str) -> Option<SpaceRole> {
    people.iter().find(|p| p.id == id)?.role
}

#[test]
fn invite_receive_accept_roles_and_remove() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = start(&server);

    // Alice invites Bob: he's invited, not a member yet.
    let out = invite(&server, &mut alice, &list, "bob", None);
    assert_eq!(
        out,
        Outcome::Invited {
            user_id: bob.user_id.clone()
        }
    );
    let (people, invited, _) = members(&server, &mut alice, &list);
    assert_eq!(people.len(), 1);
    assert_eq!(invited.len(), 1);

    // Bob sees one invitation from Alice, her key new to him, and joins.
    let inv = invitation(&server, &mut bob);
    assert_eq!(inv.space_id, list);
    assert_eq!(inv.name.as_deref(), Some("Groceries"));
    assert_eq!(inv.from.id, alice.user_id);
    assert_eq!(inv.key_status, KeyState::New);
    assert!(!inv.viewer && !inv.routine);
    assert_eq!(
        accept(&server, &mut bob, &inv.share_id),
        Outcome::Joined {
            space_id: list.clone()
        }
    );
    assert_eq!(bob.sync(&server), None);
    assert_eq!(bob.title(&task(1)), Some(json!("Milk")));
    // Nothing is left to answer.
    let now = bob.now();
    match bob.sharing(&server, &SharingEvent::ReceiveShares { now, ask: None }) {
        Outcome::Received { invitations, .. } => assert!(invitations.is_empty()),
        other => panic!("{other:?}"),
    }

    // Alice sees Bob as an editor; asking again is "already a member".
    assert_eq!(alice.sync(&server), None);
    let (people, invited, _) = members(&server, &mut alice, &list);
    assert_eq!(people.len(), 2);
    assert!(invited.is_empty());
    assert_eq!(role_of(&people, &bob.user_id), Some(SpaceRole::Editor));
    assert_eq!(role_of(&people, &alice.user_id), Some(SpaceRole::Owner));
    match invite(&server, &mut alice, &list, "bob", None) {
        Outcome::Failed(f) => assert_eq!(f.code, "already_member"),
        other => panic!("{other:?}"),
    }

    // A viewer.
    let now = alice.now();
    let out = alice.sharing(
        &server,
        &SharingEvent::SetRole {
            now,
            list: list.clone(),
            user: bob.user_id.clone(),
            role: Role::Viewer,
        },
    );
    assert_eq!(out, Outcome::RoleSet);
    let (people, _, _) = members(&server, &mut alice, &list);
    assert_eq!(role_of(&people, &bob.user_id), Some(SpaceRole::Viewer));

    // The housekeeping has nothing to do for a plain share.
    let now = alice.now();
    let out = alice.sharing(&server, &SharingEvent::Refresh { now });
    assert!(
        matches!(out, Outcome::Refreshed { rekeyed: 0, .. }),
        "{out:?}"
    );
    assert_eq!(key_version(&alice, &list), 1);

    // Alice takes him out: he's no member, the list's key has a new version.
    let now = alice.now();
    let out = alice.sharing(
        &server,
        &SharingEvent::Remove {
            now,
            list: list.clone(),
            user: bob.user_id.clone(),
        },
    );
    assert_eq!(out, removed());
    let (people, invited, _) = members(&server, &mut alice, &list);
    assert_eq!((people.len(), invited.len()), (1, 0));
    assert_eq!(
        server.count(&format!(
            "select count(*) from space_members where user_id = '{}' and space_id = '{list}'",
            bob.user_id
        )),
        0
    );
    assert_eq!(key_version(&alice, &list), 2, "the key was not rotated");
    assert_eq!(alice.sync(&server), None);

    // Bob's next sync lets the list go.
    let _ = bob.sync(&server);
    assert_eq!(bob.title(&task(1)), None);
    assert!(alice.warnings.is_empty(), "{:?}", alice.warnings);
}

#[test]
fn leaving_a_list_and_the_owner_makes_a_new_key() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = start(&server);
    assert!(matches!(
        invite(&server, &mut alice, &list, "bob", Some(Role::Editor)),
        Outcome::Invited { .. }
    ));
    let inv = invitation(&server, &mut bob);
    assert!(matches!(
        accept(&server, &mut bob, &inv.share_id),
        Outcome::Joined { .. }
    ));
    assert_eq!(bob.sync(&server), None);
    assert_eq!(bob.title(&task(1)), Some(json!("Milk")));

    let now = bob.now();
    let out = bob.sharing(
        &server,
        &SharingEvent::Leave {
            now,
            list: list.clone(),
        },
    );
    assert_eq!(out, Outcome::Left);
    let _ = bob.sync(&server);
    assert_eq!(bob.title(&task(1)), None);

    // Alice's next sync says someone who held the key went; the housekeeping makes a new one.
    assert_eq!(alice.sync(&server), None);
    let now = alice.now();
    let out = alice.sharing(&server, &SharingEvent::Refresh { now });
    assert!(
        matches!(out, Outcome::Refreshed { rekeyed: 1, .. }),
        "{out:?}"
    );
    assert_eq!(key_version(&alice, &list), 2);
    assert!(alice.warnings.is_empty(), "{:?}", alice.warnings);
}

#[test]
fn a_viewer_invitation_and_handing_the_list_over() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = start(&server);
    assert!(matches!(
        invite(&server, &mut alice, &list, "bob", Some(Role::Viewer)),
        Outcome::Invited { .. }
    ));
    let inv = invitation(&server, &mut bob);
    assert!(inv.viewer);
    assert!(matches!(
        accept(&server, &mut bob, &inv.share_id),
        Outcome::Joined { .. }
    ));
    assert_eq!(bob.sync(&server), None);
    assert_eq!(alice.sync(&server), None);
    let (people, _, _) = members(&server, &mut alice, &list);
    assert_eq!(role_of(&people, &bob.user_id), Some(SpaceRole::Viewer));

    // Bob becomes the owner (an editor first: the server hands lists to members who write).
    let now = alice.now();
    let out = alice.sharing(
        &server,
        &SharingEvent::MakeOwner {
            now,
            list: list.clone(),
            user: bob.user_id.clone(),
        },
    );
    assert!(matches!(out, Outcome::OwnerMade { .. }), "{out:?}");
    let (people, _, _) = members(&server, &mut alice, &list);
    assert_eq!(role_of(&people, &bob.user_id), Some(SpaceRole::Owner));
    assert_eq!(role_of(&people, &alice.user_id), Some(SpaceRole::Editor));
}

#[test]
fn declining_an_invitation() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = start(&server);
    assert!(matches!(
        invite(&server, &mut alice, &list, "bob", None),
        Outcome::Invited { .. }
    ));
    let inv = invitation(&server, &mut bob);
    let now = bob.now();
    let out = bob.sharing(
        &server,
        &SharingEvent::Decline {
            now,
            share_id: inv.share_id.clone(),
        },
    );
    assert_eq!(out, Outcome::Declined);
    let now = bob.now();
    match bob.sharing(&server, &SharingEvent::ReceiveShares { now, ask: None }) {
        Outcome::Received { invitations, .. } => assert!(invitations.is_empty()),
        other => panic!("{other:?}"),
    }
    match accept(&server, &mut bob, &inv.share_id) {
        Outcome::Failed(f) => assert_eq!(f.code, "share_gone"),
        other => panic!("{other:?}"),
    }
    assert_eq!(bob.sync(&server), None);
    assert_eq!(bob.title(&task(1)), None);
    // Nobody joined.
    assert_eq!(alice.sync(&server), None);
    let (people, _, _) = members(&server, &mut alice, &list);
    assert_eq!(people.len(), 1);
}

#[test]
fn an_address_without_an_account() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, _bob, list) = start(&server);
    // Nobody has it: no invitation went out.
    let out = invite(&server, &mut alice, &list, "nobody", None);
    match out {
        Outcome::NoAccount { email: e, .. } => assert_eq!(e, email("nobody")),
        other => panic!("{other:?}"),
    }
    // By email: a pending invitation, or the server says it can't mail.
    let now = alice.now();
    let out = alice.sharing(
        &server,
        &SharingEvent::InviteByEmail {
            now,
            list: list.clone(),
            email: email("nobody"),
            locale: Some("en".into()),
        },
    );
    match out {
        Outcome::InvitedByEmail { via } => {
            assert!(via.is_some());
            let now = alice.now();
            let pending = match alice.sharing(
                &server,
                &SharingEvent::Members {
                    now,
                    list: list.clone(),
                },
            ) {
                Outcome::Members { pending, .. } => pending,
                other => panic!("{other:?}"),
            };
            assert_eq!(pending.len(), 1);
            assert_eq!(pending[0].email, email("nobody"));
            let now = alice.now();
            let out = alice.sharing(
                &server,
                &SharingEvent::WithdrawInvite {
                    now,
                    list: list.clone(),
                    pending: pending[0].id.clone(),
                },
            );
            assert_eq!(out, Outcome::Withdrawn);
            assert_eq!(members(&server, &mut alice, &list).2, 0);
        }
        Outcome::NoMail => {}
        other => panic!("{other:?}"),
    }
    assert!(alice.warnings.is_empty(), "{:?}", alice.warnings);
}

/// The web's `userFor` fallback: without user discovery an address that no list connects to the
/// asker is found among her contacts (only with a key of the current generation).
#[test]
fn without_discovery_a_contact_is_invited_and_a_stranger_is_not() {
    // The default server proves addresses by code: no user discovery. One that has it makes the
    // contact (an invitation trusts the key), then the same database goes on without it.
    let Some(mut server) = Server::start_discoverable() else {
        return;
    };
    let clock = Clock::new();
    let mut alice = sign_up(&server, &clock, "alice");
    let first = make_list(&server, &mut alice, "alice", &task(1), "Milk");
    let second = make_list(&server, &mut alice, "alice", &task(2), "Eggs");
    open(&server, &mut alice);
    assert_eq!(alice.sync(&server), None);
    let mut bob = sign_up(&server, &clock, "bob");
    open(&server, &mut bob);
    let mut carol = sign_up(&server, &clock, "carol");
    open(&server, &mut carol);

    assert!(matches!(
        invite(&server, &mut alice, &first, "bob", None),
        Outcome::Invited { .. }
    ));
    // Bob declines: nothing connects them any more but Alice's contact.
    let inv = invitation(&server, &mut bob);
    let now = bob.now();
    let out = bob.sharing(
        &server,
        &SharingEvent::Decline {
            now,
            share_id: inv.share_id,
        },
    );
    assert_eq!(out, Outcome::Declined);

    server.restart_with(&[("ENSYDO_USER_DISCOVERY", "off")]);
    let info = server.json("GET", "/api/instance", None, Value::Null).1;
    assert_eq!(info["discovery"], json!(false), "{info}");

    // The server alone no longer finds Bob for Alice: only her contact does.
    let token = alice.token.clone();
    let (status, _) = server.json(
        "GET",
        &format!("/api/users?email={}", email("bob")),
        token.as_deref(),
        Value::Null,
    );
    assert_eq!(status, 404);

    // The contacts are what the shell suggests.
    let now = alice.now();
    match alice.sharing(&server, &SharingEvent::Contacts { now }) {
        Outcome::Contacts { contacts, .. } => {
            assert_eq!(contacts.len(), 1, "{contacts:?}");
            assert_eq!(contacts[0].email, email("bob"));
        }
        other => panic!("{other:?}"),
    }
    // A stranger isn't found; the server finds no one for her and she has no such contact.
    match invite(&server, &mut alice, &second, "carol", None) {
        Outcome::NoAccount { email: e, .. } => assert_eq!(e, email("carol")),
        other => panic!("{other:?}"),
    }
    // The contact is, by the address in any case.
    let now = alice.now();
    let out = alice.sharing(
        &server,
        &SharingEvent::Invite {
            now,
            list: second.clone(),
            email: email("Bob"),
            role: None,
            trusted_fingerprint: None,
        },
    );
    assert!(matches!(out, Outcome::Invited { .. }), "{out:?}");
    // Bob receives and joins it.
    let inv = invitation(&server, &mut bob);
    assert!(matches!(
        accept(&server, &mut bob, &inv.share_id),
        Outcome::Joined { .. }
    ));
    assert_eq!(bob.sync(&server), None);
    assert_eq!(bob.title(&task(2)), Some(json!("Eggs")));
    assert!(alice.warnings.is_empty(), "{:?}", alice.warnings);
}

/// Bob's new identity on the server (the server keeps the first key a user registers, so a reset
/// is made in the database): the public key and the X-Wing one it holds now.
fn replace_identity(server: &Server, bob: &Phone) -> (String, String) {
    let public = to_base64(&random32());
    let mut kem = [0u8; 1216];
    OsRandom.fill(&mut kem);
    let kem = to_base64(&kem);
    server.exec(&format!(
        "update user_keys set public_key = '{public}', kem_public_key = '{kem}' where user_id = '{}'",
        bob.user_id
    ));
    (public, kem)
}

/// Bob gets `from`'s keys (real ones, which an invitation can be sealed to).
fn copy_identity(server: &Server, from: &Phone, bob: &Phone) -> (String, String) {
    let key = |column: &str| {
        server.text(&format!(
            "select {column} from user_keys where user_id = '{}'",
            from.user_id
        ))
    };
    let (public, kem) = (key("public_key"), key("kem_public_key"));
    server.exec(&format!(
        "delete from user_keys where user_id = '{}'; \
         update user_keys set public_key = '{public}', kem_public_key = '{kem}' where user_id = '{}'",
        from.user_id, bob.user_id
    ));
    (public, kem)
}

/// Alice trusted Bob's first key; he registers another. She sees the fingerprint and may invite
/// only with the key she saw: a key that changed again meanwhile asks again.
#[test]
fn a_changed_key_is_trusted_only_as_the_user_saw_it() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = start(&server);
    assert!(matches!(
        invite(&server, &mut alice, &list, "bob", None),
        Outcome::Invited { .. }
    ));
    let inv = invitation(&server, &mut bob);
    let now = bob.now();
    let out = bob.sharing(
        &server,
        &SharingEvent::Decline {
            now,
            share_id: inv.share_id,
        },
    );
    assert_eq!(out, Outcome::Declined);

    let (seen, seen_kem) = replace_identity(&server, &bob);
    let asked = invite(&server, &mut alice, &list, "bob", None);
    let Outcome::KeyChanged {
        user_id,
        public_key,
        kem_public_key,
        fingerprint,
    } = asked
    else {
        panic!("the key changed, so Alice is asked");
    };
    assert_eq!(user_id, bob.user_id);
    assert_eq!(public_key, seen);
    assert_eq!(kem_public_key.as_deref(), Some(seen_kem.as_str()));
    assert_eq!(
        fingerprint,
        ensydo_kernel::keys::fingerprint(&seen, Some(&seen_kem)).unwrap()
    );
    assert!(!fingerprint.is_empty());

    // It changes again before she answers: the key she looked at isn't Bob's any more.
    // (Carol's real keys: the invitation is sealed to them.)
    let mut carol = sign_up(&server, &Clock::new(), "carol");
    open(&server, &mut carol);
    let (now_key, now_kem) = copy_identity(&server, &carol, &bob);
    let now_fingerprint = ensydo_kernel::keys::fingerprint(&now_key, Some(&now_kem)).unwrap();
    // What she saw, and the signing key she'd see now with the KEM key she saw (a swapped KEM
    // key alone is a change too): neither is the keys Bob has now.
    for stale in [
        fingerprint.clone(),
        ensydo_kernel::keys::fingerprint(&now_key, Some(&seen_kem)).unwrap(),
    ] {
        let now = alice.now();
        let again = alice.sharing(
            &server,
            &SharingEvent::Invite {
                now,
                list: list.clone(),
                email: email("bob"),
                role: None,
                trusted_fingerprint: Some(stale),
            },
        );
        match again {
            Outcome::KeyChanged {
                public_key,
                fingerprint,
                ..
            } => {
                assert_eq!(public_key, now_key);
                assert_eq!(fingerprint, now_fingerprint);
            }
            other => panic!("not asked again: {other:?}"),
        }
    }
    assert_eq!(
        server.count(&format!(
            "select count(*) from space_shares where to_user = '{}'",
            bob.user_id
        )),
        0,
        "nothing was sent"
    );

    // The key she is shown now, trusted as shown.
    let now = alice.now();
    let out = alice.sharing(
        &server,
        &SharingEvent::Invite {
            now,
            list: list.clone(),
            email: email("bob"),
            role: None,
            trusted_fingerprint: Some(now_fingerprint.clone()),
        },
    );
    assert_eq!(
        out,
        Outcome::Invited {
            user_id: bob.user_id.clone()
        }
    );
    assert!(alice.warnings.is_empty(), "{:?}", alice.warnings);
}

/// Vouching for the sender's key takes the key the user compared.
#[test]
fn accepting_as_verified_needs_the_key_that_was_compared() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = start(&server);
    assert!(matches!(
        invite(&server, &mut alice, &list, "bob", None),
        Outcome::Invited { .. }
    ));
    let inv = invitation(&server, &mut bob);
    assert!(!inv.from.public_key.is_empty());
    assert_eq!(
        inv.from.fingerprint,
        ensydo_kernel::keys::fingerprint(&inv.from.public_key, inv.from.kem_public_key.as_deref())
            .unwrap()
    );
    let other = ensydo_kernel::keys::fingerprint(&to_base64(&random32()), None).unwrap();
    for expected_fingerprint in [None, Some(other)] {
        let now = bob.now();
        let out = bob.sharing(
            &server,
            &SharingEvent::Accept {
                now,
                share_id: inv.share_id.clone(),
                verified: true,
                expected_fingerprint,
                space_id: None,
            },
        );
        match out {
            Outcome::Failed(f) => assert_eq!(f.code, "key_changed"),
            other => panic!("not refused: {other:?}"),
        }
    }
    let now = bob.now();
    let out = bob.sharing(
        &server,
        &SharingEvent::Accept {
            now,
            share_id: inv.share_id.clone(),
            verified: true,
            expected_fingerprint: Some(inv.from.fingerprint.clone()),
            space_id: None,
        },
    );
    assert_eq!(
        out,
        Outcome::Joined {
            space_id: list.clone()
        }
    );
}

/// A list the server doesn't know has just this user; and what the members screen kept goes
/// when the people change.
#[test]
fn members_of_an_unsynced_list_and_the_cache() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, _bob, list) = start(&server);
    let (people, invited, pending) = members(&server, &mut alice, "no-such-list");
    assert_eq!((people.len(), invited.len(), pending), (0, 0, 0));

    let (people, _, _) = members(&server, &mut alice, &list);
    assert_eq!(people.len(), 1);
    assert!(alice.core.members(&list).is_some());
    assert!(matches!(
        invite(&server, &mut alice, &list, "bob", None),
        Outcome::Invited { .. }
    ));
    assert_eq!(alice.core.members(&list), None, "stale after an invite");
    let _ = members(&server, &mut alice, &list);
    assert!(alice.core.members(&list).is_some());
}

/// Two housekeeping flows back to back: the second asks nothing of the server (or the store)
/// before the first has ended.
#[test]
fn housekeeping_flows_run_one_at_a_time() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, _bob, _list) = start(&server);
    let (a, b) = (alice.now(), alice.now());
    let (started, done) = alice.sharing_pair(
        &server,
        &SharingEvent::Refresh { now: a },
        &SharingEvent::Refresh { now: b },
    );
    assert!(started[0] > 0, "the first starts at once");
    assert_eq!(started[1], 0, "the second waits for the first");
    assert_eq!(done.len(), 2);
    assert!(done.iter().all(|o| matches!(o, Outcome::Refreshed { .. })));
}

/// The app on `phone` signed in and on screen: its screens started for the account, with the
/// invitations followed, as the Android app does. From then on, each sync runs the sharing
/// housekeeping by itself (the web's `#sync`).
fn follow(server: &Server, phone: &mut Phone, name: &str) {
    use ensydo_core::screens::{Event as ScreensEvent, Language, ScreenKey};
    let now = phone.now();
    phone.run(
        server,
        ensydo_core::Event::Screens(ScreensEvent::Start {
            now,
            zone: "Europe/Berlin".into(),
            me: Some(phone.user_id.clone()),
            inbox_name: "Inbox".into(),
            language: Language {
                language: "en".into(),
                day_first: true,
            },
            week_starts_on: None,
            server: None,
            email: Some(email(name)),
        }),
    );
    phone.run(
        server,
        ensydo_core::Event::Screens(ScreensEvent::Show {
            key: ScreenKey::Invitations,
        }),
    );
}

/// How many housekeeping runs ended since the last look, and the last one's outcome.
fn refreshed(phone: &mut Phone) -> (usize, Option<Outcome>) {
    use ensydo_core::features::sharing::{Call, SharingOp};
    let runs: Vec<Outcome> = std::mem::take(&mut phone.sharing_ops)
        .into_iter()
        .filter_map(|op| match op {
            SharingOp::Done {
                call: Call::Refresh,
                result,
            } => Some(result),
            _ => None,
        })
        .collect();
    (runs.len(), runs.last().cloned())
}

/// Sends `event` and answers what follows until nothing is open, as [`Phone::run`] does;
/// `served` sees each server call (method in lower case, path) once it was answered.
fn drive(
    server: &Server,
    phone: &mut Phone,
    event: ensydo_core::Event,
    mut served: impl FnMut(&mut Phone, &str, &str),
) {
    use ensydo_core::{Answer, Effect, ServerOp, SyncOp};
    let mut open = Vec::new();
    let mut account = Vec::new();
    let first = phone.core.update(event);
    phone.take(first, &mut open, &mut account);
    while !open.is_empty() {
        let r = open.remove(0);
        let id = r.id.unwrap();
        let call = match &r.effect {
            Effect::Server(ServerOp::Fetch { path, method, .. }) => {
                Some((format!("{method:?}").to_lowercase(), path.clone()))
            }
            _ => None,
        };
        let answer = match r.effect {
            Effect::Storage(op) => phone.store.answer(op),
            Effect::Compute(op) => ensydo_core::compute(op),
            Effect::Server(op) => phone.serve(server, op),
            Effect::Sync(SyncOp::BeforeMerge { .. }) => Answer::Done,
            other => panic!("not a request: {other:?}"),
        };
        if let Some((method, path)) = call {
            served(phone, &method, &path);
        }
        let next = phone
            .core
            .resolve_at(id, phone.clock.tick(), answer)
            .unwrap();
        phone.take(next, &mut open, &mut account);
    }
}

/// Alice's list shared with Bob (an editor), both synced, both apps on screen.
fn shared(server: &Server) -> (Phone, Phone, String) {
    let (mut alice, mut bob, list) = start(server);
    assert!(matches!(
        invite(server, &mut alice, &list, "bob", Some(Role::Editor)),
        Outcome::Invited { .. }
    ));
    let inv = invitation(server, &mut bob);
    assert!(matches!(
        accept(server, &mut bob, &inv.share_id),
        Outcome::Joined { .. }
    ));
    assert_eq!(bob.sync(server), None);
    assert_eq!(bob.title(&task(1)), Some(json!("Milk")));
    follow(server, &mut alice, "alice");
    follow(server, &mut bob, "bob");
    assert_eq!(alice.sync(server), None);
    assert_eq!(bob.sync(server), None);
    refreshed(&mut alice);
    refreshed(&mut bob);
    (alice, bob, list)
}

/// Another person in Alice's list, as an editor, with the app on screen.
fn joined(server: &Server, alice: &mut Phone, list: &str, name: &str) -> Phone {
    let clock = alice.clock.clone();
    let mut phone = sign_up(server, &clock, name);
    open(server, &mut phone);
    assert!(matches!(
        invite(server, alice, list, name, Some(Role::Editor)),
        Outcome::Invited { .. }
    ));
    let inv = invitation(server, &mut phone);
    assert!(matches!(
        accept(server, &mut phone, &inv.share_id),
        Outcome::Joined { .. }
    ));
    follow(server, &mut phone, name);
    assert_eq!(phone.sync(server), None);
    phone
}

/// m6z6i52m: Bob leaves by himself. Alice's app never sends the housekeeping, yet her next sync
/// gives the list a new key, once.
#[test]
fn someone_leaving_gets_a_new_key_on_the_owners_next_sync() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = shared(&server);
    let now = bob.now();
    let out = bob.sharing(
        &server,
        &SharingEvent::Leave {
            now,
            list: list.clone(),
        },
    );
    assert_eq!(out, Outcome::Left);
    assert_eq!(key_version(&alice, &list), 1);

    assert_eq!(alice.sync(&server), None);
    let (runs, last) = refreshed(&mut alice);
    assert_eq!(runs, 1, "one housekeeping run for one sync");
    assert!(
        matches!(last, Some(Outcome::Refreshed { rekeyed: 1, .. })),
        "{last:?}"
    );
    assert_eq!(key_version(&alice, &list), 2, "the key was not rotated");
    // The next sync has nothing left to do, and runs it once again, no more.
    assert_eq!(alice.sync(&server), None);
    let (runs, last) = refreshed(&mut alice);
    assert_eq!(runs, 1);
    assert!(
        matches!(last, Some(Outcome::Refreshed { rekeyed: 0, .. })),
        "{last:?}"
    );
    assert_eq!(key_version(&alice, &list), 2);
    assert!(alice.warnings.is_empty(), "{:?}", alice.warnings);
}

/// m6z6i52m: Alice takes Bob out, and the connection is lost right after the server did: the
/// new key never went out. Her next sync makes it.
#[test]
fn a_removal_cut_off_after_the_server_gets_its_new_key_on_the_next_sync() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, bob, list) = shared(&server);
    let gone = format!("/spaces/{list}/members/{}", bob.user_id);
    let now = alice.now();
    let remove = ensydo_core::Event::Sharing(SharingEvent::Remove {
        now,
        list: list.clone(),
        user: bob.user_id.clone(),
    });
    let mut cut = false;
    drive(&server, &mut alice, remove, |phone, method, path| {
        if path == gone && method == "delete" {
            // The server took him out; the connection goes before anything else gets through.
            phone.offline = true;
            cut = true;
        }
    });
    assert!(cut, "no DELETE of the member");
    assert_eq!(
        server.count(&format!(
            "select count(*) from space_members where user_id = '{}' and space_id = '{list}'",
            bob.user_id
        )),
        0
    );
    assert_eq!(key_version(&alice, &list), 1, "the new key didn't go out");

    // Offline, the sync fails and nothing runs; back online, the next sync makes the key.
    assert!(alice.sync(&server).is_some());
    assert_eq!(refreshed(&mut alice).0, 0);
    alice.offline = false;
    assert_eq!(alice.sync(&server), None);
    let (runs, last) = refreshed(&mut alice);
    assert_eq!(runs, 1);
    assert!(
        matches!(last, Some(Outcome::Refreshed { rekeyed: 1, .. })),
        "{last:?}"
    );
    assert_eq!(key_version(&alice, &list), 2, "the key was not rotated");
}

/// After a sync, a member's app says which key version it holds (`confirmKeyVersions`), which
/// the owner's re-encryption waits for.
#[test]
fn a_members_sync_confirms_the_key_version_held() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (_alice, bob, list) = shared(&server);
    let confirmed = bob
        .store
        .all()
        .unwrap()
        .into_iter()
        .filter(|r| r.space_id == list)
        .filter_map(|r| r.payload)
        .filter(|p| p["type"] == "member" && p["fields"]["user"] == json!(bob.user_id))
        .filter_map(|p| p["fields"]["keyVersion"].as_u64())
        .max();
    assert_eq!(
        confirmed,
        Some(1),
        "Bob's member record names no key version"
    );
}

/// After a sync the invitations are asked of the server only when the pull says the shares
/// changed (`receiveChangedShares`), as the web does; an invitation sent meanwhile is.
#[test]
fn the_shares_are_fetched_after_a_sync_only_when_they_changed() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    use ensydo_core::screens::{Screen, ScreenKey};
    let (mut alice, mut bob, list) = start(&server);
    follow(&server, &mut bob, "bob");
    let sync = |server: &Server, bob: &mut Phone| {
        let now = bob.now();
        let mut fetched = 0;
        drive(
            server,
            bob,
            ensydo_core::Event::Sync(ensydo_core::features::sync::Event::Sync { now }),
            |_, method, path| {
                if method == "get" && path == "/shares" {
                    fetched += 1;
                }
            },
        );
        fetched
    };
    // The first after the start fetches them; nothing changed since: the next doesn't.
    sync(&server, &mut bob);
    assert_eq!(sync(&server, &mut bob), 0, "fetched with nothing changed");
    // Alice invites him: his next sync's pull says so, and they're fetched.
    assert!(matches!(
        invite(&server, &mut alice, &list, "bob", None),
        Outcome::Invited { .. }
    ));
    assert!(sync(&server, &mut bob) > 0, "the invitation wasn't fetched");
    match bob.core.screen(&ScreenKey::Invitations) {
        Some(Screen::Invitations(m)) => assert_eq!(m.invitations.len(), 1),
        other => panic!("{other:?}"),
    }
}

/// m6z6i52m: Alice, Bob and Carol share a list; Bob leaves. Alice's next sync gives the list a
/// new key by itself and sends it to Carol; what Alice writes then is under that key on the
/// server, and Carol reads it.
#[test]
fn after_someone_leaves_the_others_read_what_is_written_under_the_new_key() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = shared(&server);
    let mut carol = joined(&server, &mut alice, &list, "carol");
    assert_eq!(carol.title(&task(1)), Some(json!("Milk")));
    assert_eq!(alice.sync(&server), None);
    refreshed(&mut alice);

    let now = bob.now();
    let out = bob.sharing(
        &server,
        &SharingEvent::Leave {
            now,
            list: list.clone(),
        },
    );
    assert_eq!(out, Outcome::Left);

    let owner = alice.user_id.clone();
    let sent_to = |user: &str| {
        server.count(&format!(
            "select count(*) from space_shares where space_id = '{list}' and from_user = '{owner}' \
             and to_user = '{user}' and kind = 'key'"
        ))
    };
    let (carol_before, bob_before) = (sent_to(&carol.user_id), sent_to(&bob.user_id));

    // Alice's sync runs the housekeeping: a new key, and it goes to Carol, not to Bob.
    assert_eq!(alice.sync(&server), None);
    let (_, last) = refreshed(&mut alice);
    assert!(
        matches!(last, Some(Outcome::Refreshed { rekeyed: 1, .. })),
        "{last:?}"
    );
    assert_eq!(key_version(&alice, &list), 2);
    // (The new version and the chain before it; Carol's sync below shows she got version 2.)
    assert!(
        sent_to(&carol.user_id) > carol_before,
        "the server holds no new key for Carol"
    );
    assert_eq!(
        sent_to(&bob.user_id),
        bob_before,
        "Bob was sent the new key"
    );

    // A task Alice writes now is under version 2, as the server holds it.
    let now = alice.now();
    let write = ensydo_core::features::sync::Event::Write {
        now,
        record: ensydo_kernel::sync::engine::RecordRef {
            space_id: list.clone(),
            id: task(2),
            // The list's current key.
            key_id: String::new(),
        },
        fields: obj(json!({ "title": "Bread", "order": "a1" })),
    };
    assert_eq!(alice.sync_call(&server, write), None);
    assert_eq!(alice.sync(&server), None);
    let v2 = format!("{list}:2");
    assert_eq!(
        server.text(&format!(
            "select key_id from records where space_id = '{list}' and id = '{}'",
            task(2)
        )),
        v2
    );

    // Carol takes the new key from the shares and reads the task.
    assert_eq!(carol.sync(&server), None);
    assert_eq!(carol.sync(&server), None);
    assert_eq!(key_version(&carol, &list), 2, "Carol has no key version 2");
    assert_eq!(carol.title(&task(2)), Some(json!("Bread")));
    let held = carol.store.get(&task(2)).unwrap().unwrap();
    assert_eq!(held.key_id, v2);
    assert!(alice.warnings.is_empty(), "{:?}", alice.warnings);
    assert!(carol.warnings.is_empty(), "{:?}", carol.warnings);
}

/// 2UISYvKQ: Alice makes a new key, writes under it and hands the list to Bob, who hasn't taken
/// that key when he removes her. He knew the list goes to him, from a first try cut off after its
/// message. His new key comes after hers, never as another one of the same version, and what she
/// wrote stays readable.
#[test]
fn the_next_owner_takes_the_waiting_key_before_removing_the_old_owner() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = shared(&server);
    let mut carol = joined(&server, &mut alice, &list, "carol");
    let mut dan = joined(&server, &mut alice, &list, "dan");
    assert_eq!(alice.sync(&server), None);
    let hand_over = |phone: &mut Phone, to: &str| SharingEvent::MakeOwner {
        now: phone.now(),
        list: list.clone(),
        user: to.to_owned(),
    };

    // The first try: all three are told, then the connection goes.
    let first = ensydo_core::Event::Sharing(hand_over(&mut alice, &bob.user_id));
    let shares = format!("/spaces/{list}/shares");
    let mut told = 0;
    drive(&server, &mut alice, first, |phone, method, path| {
        if path == shares && method == "post" {
            told += 1;
            phone.offline = told == 3;
        }
    });
    assert_eq!(told, 3);
    alice.offline = false;
    assert_eq!(bob.sync(&server), None);

    // Dan leaves, so the second try makes a new key first.
    let now = dan.now();
    let out = dan.sharing(
        &server,
        &SharingEvent::Leave {
            now,
            list: list.clone(),
        },
    );
    assert_eq!(out, Outcome::Left);
    let again = hand_over(&mut alice, &bob.user_id);
    let out = alice.sharing(&server, &again);
    assert!(matches!(out, Outcome::OwnerMade { .. }), "{out:?}");
    assert_eq!(key_version(&alice, &list), 2);
    let now = alice.now();
    let write = ensydo_core::features::sync::Event::Write {
        now,
        record: ensydo_kernel::sync::engine::RecordRef {
            space_id: list.clone(),
            id: task(2),
            key_id: String::new(),
        },
        fields: obj(json!({ "title": "Bread", "order": "a1" })),
    };
    assert_eq!(alice.sync_call(&server, write), None);
    assert_eq!(alice.sync(&server), None);

    // Bob, with the first key only, takes Alice out.
    assert_eq!(key_version(&bob, &list), 1);
    let now = bob.now();
    let out = bob.sharing(
        &server,
        &SharingEvent::Remove {
            now,
            list: list.clone(),
            user: alice.user_id.clone(),
        },
    );
    assert!(matches!(out, Outcome::Removed { .. }), "{out:?}");
    assert_eq!(key_version(&bob, &list), 3);
    for phone in [&mut bob, &mut carol] {
        assert_eq!(phone.sync(&server), None);
        assert_eq!(phone.sync(&server), None);
        assert_eq!(phone.title(&task(2)), Some(json!("Bread")));
        assert!(phone.warnings.is_empty(), "{:?}", phone.warnings);
    }
    assert_eq!(key_version(&carol, &list), 3);
}

/// CmUuvtst: the server knows a newer key than Alice told the members with (another device of hers
/// sent it right before the handover). Her app makes a newer one and tells everyone again; when
/// that never catches up, the list stays hers.
#[test]
fn a_handover_the_server_refuses_for_a_newer_key_tells_everyone_again() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = shared(&server);
    assert_eq!(alice.sync(&server), None);
    let newest_sent = |version: u32| {
        server.exec(&format!(
            "update spaces set key_version = {version} where id = '{list}'"
        ));
    };
    let owner = || {
        server.text(&format!(
            "select user_id::text from space_members where space_id = '{list}' and role = 'owner'"
        ))
    };
    let path = format!("/spaces/{list}/owner");
    let hand_over = |alice: &mut Phone| {
        let event = ensydo_core::Event::Sharing(SharingEvent::MakeOwner {
            now: alice.now(),
            list: list.clone(),
            user: bob.user_id.clone(),
        });
        let mut asked = 0;
        drive(&server, alice, event, |_, method, p| {
            asked += u32::from(p == path && method == "post");
        });
        asked
    };

    newest_sent(1000);
    assert_eq!(hand_over(&mut alice), 3);
    assert_eq!(owner(), alice.user_id);

    let held = key_version(&alice, &list);
    newest_sent(u32::try_from(held).unwrap() + 1);
    assert_eq!(hand_over(&mut alice), 2);
    assert_eq!(owner(), bob.user_id);
    assert_eq!(key_version(&alice, &list), held + 1);
    assert_eq!(bob.sync(&server), None);
    assert_eq!(key_version(&bob, &list), held + 1);
}

/// Alice hands the list to Bob, and the server's answer doesn't reach her. Her app notes it with
/// the next sync, so the key Bob makes when he takes Carol out is taken and she keeps reading.
#[test]
fn a_handover_whose_answer_was_lost_is_noted_later() {
    noted_later(Fault::LoseAnswer);
}

/// The same when the request reached the server twice, and the answer is the second one's: Alice
/// isn't the owner anymore.
#[test]
fn a_handover_sent_twice_is_noted_later() {
    noted_later(Fault::Twice);
}

fn noted_later(fault: Fault) {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = shared(&server);
    let carol = joined(&server, &mut alice, &list, "carol");
    assert_eq!(alice.sync(&server), None);
    assert_eq!(bob.sync(&server), None);

    let event = ensydo_core::Event::Sharing(SharingEvent::MakeOwner {
        now: alice.now(),
        list: list.clone(),
        user: bob.user_id.clone(),
    });
    let owner = format!("/spaces/{list}/owner");
    let check = format!("{owner}?to=");
    drive(&server, &mut alice, event, |phone, method, path| {
        if method == "get" && path.starts_with(&check) {
            phone.faults.push((owner.clone(), fault));
        }
    });
    assert!(alice.faults.is_empty());
    assert_eq!(
        server.text(&format!(
            "select user_id::text from space_members where space_id = '{list}' and role = 'owner'"
        )),
        bob.user_id
    );

    assert_eq!(bob.sync(&server), None);
    let now = bob.now();
    let out = bob.sharing(
        &server,
        &SharingEvent::Remove {
            now,
            list: list.clone(),
            user: carol.user_id.clone(),
        },
    );
    assert!(matches!(out, Outcome::Removed { .. }), "{out:?}");
    let write = ensydo_core::features::sync::Event::Write {
        now: bob.now(),
        record: ensydo_kernel::sync::engine::RecordRef {
            space_id: list.clone(),
            id: task(9),
            key_id: String::new(),
        },
        fields: obj(json!({ "title": "Bread", "order": "a1" })),
    };
    assert_eq!(bob.sync_call(&server, write), None);
    assert_eq!(bob.sync(&server), None);
    for _ in 0..2 {
        assert_eq!(alice.sync(&server), None);
        let now = alice.now();
        alice.sharing(&server, &SharingEvent::Refresh { now });
    }
    assert_eq!(alice.sync(&server), None);
    assert_eq!(key_version(&alice, &list), key_version(&bob, &list));
    assert_eq!(alice.title(&task(9)), Some(json!("Bread")));
}

/// A handover that never reached the server stays noted, until its heir is taken out of the list.
#[test]
fn taking_someone_out_ends_a_handover_to_them() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, bob, list) = shared(&server);
    assert_eq!(alice.sync(&server), None);
    let event = ensydo_core::Event::Sharing(SharingEvent::MakeOwner {
        now: alice.now(),
        list: list.clone(),
        user: bob.user_id.clone(),
    });
    let owner = format!("/spaces/{list}/owner");
    let check = format!("{owner}?to=");
    drive(&server, &mut alice, event, |phone, method, path| {
        if method == "get" && path.starts_with(&check) {
            phone.faults.push((owner.clone(), Fault::Unsent));
        }
    });
    let heir = |phone: &Phone| {
        let all = phone.store.all().unwrap().into_iter();
        all.filter_map(|r| r.payload)
            .find(|p| p["type"] == "owner" && p["fields"]["list"] == json!(list))
            .map(|p| p["fields"]["next"].clone())
    };
    assert_eq!(heir(&alice), Some(json!(bob.user_id)));
    let event = SharingEvent::Remove {
        now: alice.now(),
        list: list.clone(),
        user: bob.user_id.clone(),
    };
    let out = alice.sharing(&server, &event);
    assert!(matches!(out, Outcome::Removed { .. }), "{out:?}");
    assert_ne!(heir(&alice), Some(json!(bob.user_id)));
}

/// The address of the server the links are on, as the app has it.
const SITE: &str = "https://ensydo.example.test";

/// Longer than from the tests' clock ([`common::T0`]) to today: the server goes by the real time.
const LONG: u32 = 20_000;

/// `phone`'s app on screen with the server's address, showing the list's link: what
/// [`follow`] leaves out.
fn show_link(server: &Server, phone: &mut Phone, name: &str, list: &str) {
    use ensydo_core::screens::{Event as ScreensEvent, Language, ScreenKey};
    let now = phone.now();
    phone.run(
        server,
        ensydo_core::Event::Screens(ScreensEvent::Start {
            now,
            zone: "Europe/Berlin".into(),
            me: Some(phone.user_id.clone()),
            inbox_name: "Inbox".into(),
            language: Language {
                language: "en".into(),
                day_first: true,
            },
            week_starts_on: None,
            server: Some(SITE.into()),
            email: Some(email(name)),
        }),
    );
    let key = ScreenKey::ShareLink {
        list: list.to_owned(),
    };
    phone.run(
        server,
        ensydo_core::Event::Screens(ScreensEvent::Show { key }),
    );
    phone.view_link_ops.clear();
}

/// The link's screen as the app shows it now.
fn link_screen(phone: &Phone, list: &str) -> ShareLinkScreen {
    use ensydo_core::screens::{Screen, ScreenKey};
    let key = ScreenKey::ShareLink {
        list: list.to_owned(),
    };
    match phone.core.screen(&key) {
        Some(Screen::ShareLink(s)) => (**s).clone(),
        other => panic!("not the link's screen: {other:?}"),
    }
}

/// Sends a change of the link; how it ended.
fn change_link(server: &Server, phone: &mut Phone, event: LinkEvent) -> LinkOutcome {
    phone.view_link_ops.clear();
    phone.run(server, ensydo_core::Event::ViewLinks(event));
    let mut ended: Vec<LinkOutcome> = std::mem::take(&mut phone.view_link_ops)
        .into_iter()
        .filter_map(|ViewLinksOp::Done { call, result }| {
            (call.call != CallKind::Load).then_some(result)
        })
        .collect();
    assert_eq!(ended.len(), 1, "{ended:?}");
    ended.remove(0)
}

/// Alice makes the list's link: its address.
fn make_link(server: &Server, alice: &mut Phone, list: &str, days: Option<u32>) -> String {
    let now = alice.now();
    let made = change_link(
        server,
        alice,
        LinkEvent::Create {
            now,
            list: list.to_owned(),
            expires_in_days: days,
            layout: LinkLayout::Board,
        },
    );
    let LinkOutcome::Link { link } = made else {
        panic!("no link: {made:?}");
    };
    assert!(link.on);
    link.url.unwrap().expose().to_owned()
}

/// The server's answer for the address's token, and the address's fragment.
fn ask_link<'u>(server: &Server, url: &'u str) -> (u16, Value, &'u str) {
    let (path, fragment) = url
        .strip_prefix(&format!("{SITE}/s/"))
        .unwrap()
        .split_once('#')
        .unwrap();
    let (status, page) = server.json("GET", &format!("/api/view/{path}"), None, Value::Null);
    (status, page, fragment)
}

/// Whether the address works.
fn works(server: &Server, url: &str) -> bool {
    match ask_link(server, url).0 {
        200 => true,
        404 => false,
        status => panic!("the link's page answered {status}"),
    }
}

/// What someone with the address opens: the blob the server gives for its token, opened with its
/// fragment.
fn opened(server: &Server, url: &str, list: &str) -> ViewLinkContent {
    let (status, page, fragment) = ask_link(server, url);
    assert_eq!(status, 200, "{page}");
    let id = server.text(&format!(
        "select id::text from view_links where space_id = '{list}'"
    ));
    let secret = view_link_secret(fragment).unwrap();
    open_view_link(&secret, page["sealed"].as_str().unwrap(), list, &id).unwrap()
}

/// A profile on `phone`, as a sync leaves it.
fn put_profile(phone: &Phone, space: &str, name: &str) {
    let record: LocalRecord = serde_json::from_value(json!({
        "id": space, "spaceId": space, "keyId": format!("{space}:1"), "dirty": false, "rev": 1,
        "seq": 1,
        "payload": { "type": "profile", "schema": 4, "t": "0000000070000dev1",
                     "fields": { "name": name, "initials": "", "color": "teal" } }
    }))
    .unwrap();
    phone
        .store
        .modify(&[space.to_owned()], &mut |_, _| Ok(Some(record.clone())))
        .unwrap();
}

/// `user`'s contact on `phone` says their profile is in `space`.
fn name_profile(phone: &Phone, user: &str, space: &str) {
    let contact = phone
        .store
        .all()
        .unwrap()
        .into_iter()
        .find(|r| {
            r.payload
                .as_ref()
                .is_some_and(|p| p["type"] == "contact" && p["fields"]["userId"] == user)
        })
        .unwrap();
    phone
        .store
        .modify(&[contact.id], &mut |r, _| {
            let mut r = r.unwrap();
            r.payload.as_mut().unwrap()["fields"]["profile"] = json!(space);
            Ok(Some(r))
        })
        .unwrap();
}

fn versions(content: &ViewLinkContent) -> Vec<u64> {
    content.keys.iter().map(|(v, _)| *v).collect()
}

fn links(server: &Server, list: &str) -> i64 {
    server.count(&format!(
        "select count(*) from view_links where space_id = '{list}'"
    ))
}

fn failed(outcome: &LinkOutcome) -> String {
    match outcome {
        LinkOutcome::Failed(f) => f.code.clone(),
        other => panic!("went through: {other:?}"),
    }
}

/// m6z6i52m: Alice's phone makes the list's link, changes it and turns it off; the screen
/// follows by itself.
#[test]
fn a_link_is_made_changed_and_turned_off() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, _bob, list) = start(&server);
    show_link(&server, &mut alice, "alice", &list);
    let before = link_screen(&alice, &list);
    assert!(before.owner && !before.link.on, "{before:?}");
    assert_eq!(before.fetch, Fetch::Ready);

    let url = make_link(&server, &mut alice, &list, Some(LONG));
    let content = opened(&server, &url, &list);
    assert_eq!(content.owner, alice.user_id);
    assert_eq!(content.layout.as_deref(), Some("board"));
    assert_eq!(versions(&content), [1]);
    let shown = link_screen(&alice, &list);
    assert_eq!(shown.fetch, Fetch::Ready);
    assert_eq!(shown.link.url.as_ref().map(Sensitive::expose), Some(&*url));
    assert_eq!(shown.link.layout, Some(LinkLayout::Board));
    assert_eq!(shown.link.opens, Some(0));
    let expires = shown.link.expires_at.clone().unwrap();

    // The address opens the list: not in what's logged, nor in what's kept for the next start.
    let secret = url.split_once('#').unwrap().1;
    assert!(!format!("{:?}", alice.core.screen(&link_key(&list))).contains(secret));
    let kept = alice.store.get_meta("keptScreens").unwrap();
    assert!(!kept.unwrap_or_default().contains(secret));

    // A second one while there's one is refused, and the first still works.
    let now = alice.now();
    let again = LinkEvent::Create {
        now,
        list: list.clone(),
        expires_in_days: None,
        layout: LinkLayout::List,
    };
    assert_eq!(failed(&change_link(&server, &mut alice, again)), "exists");
    assert!(works(&server, &url));
    assert_eq!(
        link_screen(&alice, &list)
            .link
            .url
            .as_ref()
            .map(Sensitive::expose),
        Some(&*url)
    );

    let now = alice.now();
    let forever = LinkEvent::SetExpiry {
        now,
        list: list.clone(),
        expires_in_days: None,
    };
    assert!(matches!(
        change_link(&server, &mut alice, forever),
        LinkOutcome::Link { link } if link.expires_at.is_none()
    ));
    assert_eq!(
        server.count(&format!(
            "select count(*) from view_links where space_id = '{list}' and expires_at is null"
        )),
        1,
        "the server still has the expiry {expires}"
    );
    let now = alice.now();
    let as_list = LinkEvent::SetLayout {
        now,
        list: list.clone(),
        layout: LinkLayout::List,
    };
    assert!(matches!(
        change_link(&server, &mut alice, as_list),
        LinkOutcome::Link { link } if link.layout == Some(LinkLayout::List)
    ));
    let content = opened(&server, &url, &list);
    assert_eq!(content.layout.as_deref(), Some("list"));
    let shown = link_screen(&alice, &list).link;
    assert_eq!(
        (shown.expires_at, shown.layout),
        (None, Some(LinkLayout::List))
    );

    let now = alice.now();
    let off = LinkEvent::TurnOff {
        now,
        list: list.clone(),
    };
    assert!(matches!(
        change_link(&server, &mut alice, off),
        LinkOutcome::Link { link } if link == Link::default()
    ));
    assert!(!works(&server, &url), "it still opens");
    assert_eq!(key_version(&alice, &list), 2, "the list has no new key");
    let shown = link_screen(&alice, &list);
    assert_eq!((shown.fetch, shown.link), (Fetch::Ready, Link::default()));

    // Nothing to change any more; a new link is another one.
    let now = alice.now();
    let gone = LinkEvent::SetExpiry {
        now,
        list: list.clone(),
        expires_in_days: Some(LONG),
    };
    assert_eq!(failed(&change_link(&server, &mut alice, gone)), "no_link");
    let second = make_link(&server, &mut alice, &list, None);
    assert_ne!(second, url);
    assert_eq!(
        versions(&opened(&server, &second, &list)),
        [1, 2],
        "the new link can't read the whole list"
    );
    assert!(alice.warnings.is_empty(), "{:?}", alice.warnings);
}

fn link_key(list: &str) -> ensydo_core::screens::ScreenKey {
    ensydo_core::screens::ScreenKey::ShareLink {
        list: list.to_owned(),
    }
}

/// m6z6i52m: Bob leaves, so Alice's next sync gives the list a new key. The link must get it
/// too, or its page can't read anything written from then on.
#[test]
fn a_link_is_sealed_again_when_the_list_gets_a_new_key() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = shared(&server);
    // Alice's own profile, and Bob's as his contact names it.
    let (status, own) = server.json(
        "POST",
        "/api/profile/space",
        alice.token.as_deref(),
        json!({}),
    );
    assert_eq!(status, 200, "{own}");
    assert_eq!(alice.sync(&server), None);
    let own = own["id"].as_str().unwrap().to_owned();
    put_profile(&alice, &own, "Alice A.");
    let bobs = task(9);
    put_profile(&alice, &bobs, "Bob B.");
    name_profile(&alice, &bob.user_id, &bobs);
    show_link(&server, &mut alice, "alice", &list);
    let url = make_link(&server, &mut alice, &list, None);
    let first = opened(&server, &url, &list);
    assert_eq!(versions(&first), [1]);
    let ids = |c: &ViewLinkContent| -> Vec<String> {
        c.people
            .iter()
            .map(|p| p["id"].as_str().unwrap().to_owned())
            .collect()
    };
    assert_eq!(ids(&first), [alice.user_id.clone(), bob.user_id.clone()]);
    assert_eq!(first.people[0]["name"], "Alice A.");
    assert_eq!(first.people[1]["name"], "Bob B.");
    let told = format!("{:?}", first.people);
    assert!(!told.contains("example.test"), "an address: {told}");

    let now = bob.now();
    let out = bob.sharing(
        &server,
        &SharingEvent::Leave {
            now,
            list: list.clone(),
        },
    );
    assert_eq!(out, Outcome::Left);
    refreshed(&mut alice);
    assert_eq!(alice.sync(&server), None);
    let (_, last) = refreshed(&mut alice);
    assert!(
        matches!(
            last,
            Some(Outcome::Refreshed {
                rekeyed: 1,
                links: 1,
                ..
            })
        ),
        "{last:?}"
    );
    assert_eq!(key_version(&alice, &list), 2);
    let second = opened(&server, &url, &list);
    assert_eq!(versions(&second), [1, 2], "the link lacks the new key");
    assert_eq!(ids(&second), [alice.user_id.clone()]);

    // Nothing changed since: it isn't sealed again.
    let sealed = |server: &Server| {
        server.text(&format!(
            "select sealed from view_links where space_id = '{list}'"
        ))
    };
    let was = sealed(&server);
    assert_eq!(alice.sync(&server), None);
    let (_, last) = refreshed(&mut alice);
    assert!(
        matches!(last, Some(Outcome::Refreshed { links: 0, .. })),
        "{last:?}"
    );
    assert_eq!(sealed(&server), was);
    assert!(alice.warnings.is_empty(), "{:?}", alice.warnings);
}

/// A link whose time is up is turned off by the owner's next sync, with a new key for the list.
#[test]
fn an_expired_link_is_turned_off_after_a_sync() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, _bob, list) = start(&server);
    follow(&server, &mut alice, "alice");
    show_link(&server, &mut alice, "alice", &list);
    make_link(&server, &mut alice, &list, Some(LONG));
    assert_eq!(alice.sync(&server), None);
    assert_eq!(links(&server, &list), 1, "turned off too early");
    alice.clock.advance((i64::from(LONG) + 1) * 86_400_000);
    assert_eq!(alice.sync(&server), None);
    assert_eq!(links(&server, &list), 0);
    assert_eq!(key_version(&alice, &list), 2);
    assert_eq!(link_screen(&alice, &list).link, Link::default());
}

/// A list just made, which no sync has sent yet, gets its link in one go: its owner is told so
/// before the server knows the list.
#[test]
fn a_new_list_gets_a_link_at_once() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let mut alice = sign_up(&server, &Clock::new(), "alice");
    let list = make_list(&server, &mut alice, "alice", &task(1), "Milk");
    open(&server, &mut alice);
    show_link(&server, &mut alice, "alice", &list);
    let shown = link_screen(&alice, &list);
    assert!(shown.owner && !shown.link.on, "{shown:?}");
    let url = make_link(&server, &mut alice, &list, None);
    assert!(works(&server, &url));
}

/// Someone the list is shared with sees that there's a link, never its address, and can't
/// change it; offline the screen says so and keeps what it knew.
#[test]
fn an_editor_sees_only_that_there_is_a_link() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = shared(&server);
    show_link(&server, &mut alice, "alice", &list);
    show_link(&server, &mut bob, "bob", &list);
    assert!(!link_screen(&bob, &list).link.on);
    make_link(&server, &mut alice, &list, None);
    assert_eq!(bob.sync(&server), None);
    let shown = link_screen(&bob, &list);
    assert!(shown.link.on && !shown.owner, "{shown:?}");
    assert_eq!(shown.link.url, None);
    assert_eq!(shown.link.opens, None, "only the owner is told");

    let now = bob.now();
    let off = LinkEvent::TurnOff {
        now,
        list: list.clone(),
    };
    assert_eq!(failed(&change_link(&server, &mut bob, off)), "not_owner");
    assert_eq!(links(&server, &list), 1);
    assert_eq!(key_version(&bob, &list), 1);

    alice.offline = true;
    let now = alice.now();
    let off = LinkEvent::TurnOff {
        now,
        list: list.clone(),
    };
    failed(&change_link(&server, &mut alice, off));
    let shown = link_screen(&alice, &list);
    assert!(shown.offline && shown.link.on, "{shown:?}");
    assert!(shown.link.url.is_some());
    assert_eq!(links(&server, &list), 1);
}

/// share.groups (mRBdsDZS): `name` says yes to their invitation to Alice's group (the server's
/// accept, as the invitations banner sends it).
fn join_group(server: &Server, phone: &Phone) {
    let invite = server.text(&format!(
        "select id::text from group_invites where to_user = '{}'",
        phone.user_id
    ));
    let (status, _) = server.json(
        "POST",
        &format!("/api/groups/invites/{invite}/accept"),
        phone.token.as_deref(),
        json!({}),
    );
    assert_eq!(status, 204);
}

/// share.groups (mRBdsDZS): Alice shares her list with her group from the share sheet; Bob, in
/// the group, is invited, joins and reads it. Carol joins the group after that: Alice's next
/// housekeeping invites her too (the web's `keepGroupsInStep`), and she reads it as well.
#[test]
fn a_list_shared_with_a_group_reaches_its_people_and_who_joins_later() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = start(&server);
    let clock = alice.clock.clone();
    let mut carol = sign_up(&server, &clock, "carol");
    open(&server, &mut carol);

    let now = alice.now();
    let name = "Family".to_owned();
    alice.run(
        &server,
        ensydo_core::Event::Groups(GroupsEvent::Create { now, name }),
    );
    let group = server.text(&format!(
        "select id::text from groups where owner_id = '{}'",
        alice.user_id
    ));
    for who in ["bob", "carol"] {
        let now = alice.now();
        alice.run(
            &server,
            ensydo_core::Event::Groups(GroupsEvent::Invite {
                now,
                group: group.clone(),
                email: email(who),
                trusted_fingerprint: None,
            }),
        );
    }
    join_group(&server, &bob);

    let now = alice.now();
    alice.run(
        &server,
        ensydo_core::Event::Groups(GroupsEvent::Share {
            now,
            group: group.clone(),
            list: list.clone(),
        }),
    );
    assert_eq!(
        server.count(&format!(
            "select count(*) from space_groups where space_id = '{list}' and group_id = '{group}'"
        )),
        1,
        "the list is shared with the group"
    );
    let inv = invitation(&server, &mut bob);
    assert_eq!(inv.space_id, list);
    assert!(matches!(
        accept(&server, &mut bob, &inv.share_id),
        Outcome::Joined { .. }
    ));
    assert_eq!(bob.sync(&server), None);
    assert_eq!(bob.title(&task(1)), Some(json!("Milk")));

    // Carol joins later: Alice's housekeeping invites her.
    join_group(&server, &carol);
    let now = alice.now();
    let out = alice.sharing(&server, &SharingEvent::Refresh { now });
    assert!(
        matches!(out, Outcome::Refreshed { invited: 1, .. }),
        "{out:?}"
    );
    let inv = invitation(&server, &mut carol);
    assert_eq!(inv.space_id, list);
    assert!(matches!(
        accept(&server, &mut carol, &inv.share_id),
        Outcome::Joined { .. }
    ));
    assert_eq!(carol.sync(&server), None);
    assert_eq!(carol.title(&task(1)), Some(json!("Milk")));
    assert!(alice.warnings.is_empty(), "{:?}", alice.warnings);
}

/// A sync, and what the profile step the core ran after it ended with.
fn sync_with_profile(server: &Server, phone: &mut Phone) -> Outcome {
    phone.sharing_ops.clear();
    assert_eq!(phone.sync(server), None);
    let mut done: Vec<_> = std::mem::take(&mut phone.sharing_ops)
        .into_iter()
        .filter_map(|op| match op {
            ensydo_core::features::sharing::SharingOp::Done {
                call: ensydo_core::features::sharing::Call::SyncProfile,
                result,
            } => Some(result),
            _ => None,
        })
        .collect();
    assert_eq!(done.len(), 1, "one profile step after the sync: {done:?}");
    done.remove(0)
}

fn profile_spaces(server: &Server, phone: &Phone) -> i64 {
    server.count(&format!(
        "select count(*) from spaces s join space_members m on m.space_id = s.id
         where s.kind = 'profile' and m.user_id = '{}'",
        phone.user_id
    ))
}

/// The key of space `space` this phone holds (version 1), and its profile record's name.
fn profile_of(phone: &Phone, space: &str) -> (Option<Value>, Option<Value>) {
    let records = phone.store.all().unwrap();
    let key = records
        .iter()
        .filter_map(|r| r.payload.as_ref())
        .find(|p| p.get("type") == Some(&json!("key")) && p.get("spaceId") == Some(&json!(space)))
        .and_then(|p| p.get("key").cloned());
    let name = records
        .iter()
        .find(|r| r.id == space)
        .and_then(|r| r.payload.as_ref())
        .and_then(|p| p.get("fields")?.get("name").cloned());
    (key, name)
}

/// The profile is made once, by the core after a sync: the server hands it out, the next sync's
/// pull lists it empty and its key is minted. Alice's second device finds it with the same key
/// and reads her name; Bob, who joins her list, is given it and reads her name too (m6z6i52m).
#[test]
fn the_profile_is_made_once_and_goes_to_the_people_of_shared_lists() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = start(&server);
    follow(&server, &mut alice, "alice");

    // Handed out after a sync, minted after the next (whose pull lists it), then named.
    let no_profile = Outcome::Failed(ensydo_core::features::account::api::Failure::code(
        "no_profile",
    ));
    assert_eq!(sync_with_profile(&server, &mut alice), no_profile);
    let Outcome::ProfileSynced {
        space_id: space,
        made: true,
        ..
    } = sync_with_profile(&server, &mut alice)
    else {
        panic!("not made")
    };
    let now = alice.now();
    let out = alice.sharing(
        &server,
        &SharingEvent::UpdateProfile {
            now,
            changes: json!({ "name": "Alice" }).as_object().unwrap().clone(),
        },
    );
    assert_eq!(
        out,
        Outcome::ProfileUpdated {
            space_id: space.clone()
        }
    );
    let Outcome::ProfileSynced { space_id, made, .. } = sync_with_profile(&server, &mut alice)
    else {
        panic!("no profile")
    };
    assert_eq!((space_id.as_str(), made), (space.as_str(), false));
    assert_eq!(profile_spaces(&server, &alice), 1);
    let (key, name) = profile_of(&alice, &space);
    assert!(key.is_some());
    assert_eq!(name, Some(json!("Alice")));

    // Her second device finds it once it has pulled: the same key, her name readable.
    let clock = Clock::new();
    let mut tablet = Phone::new(&clock, "alice-tablet");
    let out = tablet.sign_in(&server, &email("alice"), &PW);
    assert!(matches!(out, AccountOutcome::SignedIn { .. }), "{out:?}");
    assert_eq!(tablet.open(&server), None);
    follow(&server, &mut tablet, "alice");
    let Outcome::ProfileSynced { space_id, made, .. } = sync_with_profile(&server, &mut tablet)
    else {
        panic!("no profile on the tablet")
    };
    assert_eq!((space_id.as_str(), made), (space.as_str(), false));
    assert_eq!(profile_of(&tablet, &space), (key, Some(json!("Alice"))));
    assert_eq!(profile_spaces(&server, &alice), 1);

    // Bob joins her list: the profile's key goes to him, and he reads her name.
    let _ = invite(&server, &mut alice, &list, "bob", None);
    let inv = invitation(&server, &mut bob);
    let _ = accept(&server, &mut bob, &inv.share_id);
    let out = sync_with_profile(&server, &mut alice);
    assert!(
        matches!(&out, Outcome::ProfileSynced { space_id, shared: 1, removed: 0, .. } if *space_id == space),
        "{out:?}"
    );
    assert_eq!(
        server.count(&format!(
            "select count(*) from space_shares where kind = 'profile' and space_id = '{space}'
             and to_user = '{}'",
            bob.user_id
        )),
        1
    );
    // Once his phone has the list, his next look for shares takes the profile's key, and the
    // sync after it brings her profile.
    assert_eq!(bob.sync(&server), None);
    let now = bob.now();
    let out = bob.sharing(&server, &SharingEvent::ReceiveShares { now, ask: None });
    assert!(matches!(out, Outcome::Received { .. }), "{out:?}");
    assert_eq!(bob.sync(&server), None);
    assert_eq!(profile_of(&bob, &space).1, Some(json!("Alice")));
    assert!(alice.warnings.is_empty(), "{:?}", alice.warnings);
}

/// Two of Alice's devices make the profile's key between the same two pulls, while Bob is in her
/// list already. The phone's loses: it must not have gone to Bob, who would keep it and never
/// read her name (d34ycVJj).
#[test]
fn a_profile_key_that_loses_to_another_devices_goes_to_nobody() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = start(&server);
    let _ = invite(&server, &mut alice, &list, "bob", None);
    let inv = invitation(&server, &mut bob);
    let _ = accept(&server, &mut bob, &inv.share_id);
    assert_eq!(bob.sync(&server), None);
    let clock = Clock::new();
    let mut tablet = Phone::new(&clock, "alice-tablet");
    let out = tablet.sign_in(&server, &email("alice"), &PW);
    assert!(matches!(out, AccountOutcome::SignedIn { .. }), "{out:?}");
    assert_eq!(tablet.open(&server), None);
    follow(&server, &mut alice, "alice");
    follow(&server, &mut tablet, "alice");

    // The server hands the space out to the tablet; the next pulls of both list it empty, and
    // both make its key, the phone first.
    let made = |out: Outcome| match out {
        Outcome::ProfileSynced {
            space_id,
            made: true,
            ..
        } => space_id,
        other => panic!("not made: {other:?}"),
    };
    let _ = sync_with_profile(&server, &mut tablet);
    let space = made(sync_with_profile(&server, &mut alice));
    assert_eq!(made(sync_with_profile(&server, &mut tablet)), space);
    let lost = profile_of(&alice, &space).0;
    assert_ne!(lost, profile_of(&tablet, &space).0, "two keys");

    // The tablet's is on the server first; the phone takes it, and one of them sends it to Bob.
    let _ = sync_with_profile(&server, &mut tablet);
    let _ = sync_with_profile(&server, &mut alice);
    assert_ne!(profile_of(&alice, &space).0, lost);
    let now = alice.now();
    let out = alice.sharing(
        &server,
        &SharingEvent::UpdateProfile {
            now,
            changes: json!({ "name": "Alice" }).as_object().unwrap().clone(),
        },
    );
    assert!(matches!(out, Outcome::ProfileUpdated { .. }), "{out:?}");
    let _ = sync_with_profile(&server, &mut alice);
    assert_eq!(bob.sync(&server), None);
    let now = bob.now();
    let out = bob.sharing(&server, &SharingEvent::ReceiveShares { now, ask: None });
    assert!(matches!(out, Outcome::Received { .. }), "{out:?}");
    assert_eq!(bob.sync(&server), None);
    assert_eq!(profile_of(&bob, &space).1, Some(json!("Alice")));
}

/// Bob's Drafts screen as his app shows it now.
fn drafts_screen(phone: &Phone) -> Vec<ensydo_core::screens::drafts::DraftRow> {
    use ensydo_core::screens::{Screen, ScreenKey};
    match phone.core.screen(&ScreenKey::Drafts) {
        Some(Screen::Drafts(s)) => s.drafts.clone(),
        other => panic!("not Drafts: {other:?}"),
    }
}

/// Bob renames a task offline while Alice moves it to a list of her own he can't open, and she
/// syncs first: his rename is a draft (History › Drafts), and Restore makes it a task again in
/// the shared list. Alice's task keeps its name.
// @feature:history.drafts
#[test]
fn a_rename_of_a_task_moved_out_of_reach_is_a_draft() {
    use ensydo_core::Event;
    use ensydo_core::features::batch::Event as Batch;
    use ensydo_core::features::history::Event as History;
    use ensydo_core::features::lists::Event as Lists;
    use ensydo_core::features::sync::Event as Sync;
    use ensydo_core::screens::drafts::DraftChange;
    use ensydo_core::screens::{Event as ScreensEvent, ScreenKey};
    use ensydo_kernel::sync::engine::RecordRef;

    /// The live tasks a phone holds: (list, title), sorted.
    fn tasks(phone: &Phone) -> Vec<(String, String)> {
        let mut all: Vec<_> = phone
            .store
            .all()
            .unwrap()
            .into_iter()
            .filter_map(|r| {
                let p = r.payload.filter(|p| p["type"] == "item")?;
                let title = p.get("fields")?.get("title")?.as_str()?.to_owned();
                Some((r.space_id, title))
            })
            .collect();
        all.sort();
        all
    }

    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = shared(&server);
    let now = alice.now();
    alice.run(
        &server,
        Event::Lists(Lists::Create {
            now,
            name: "Private".into(),
            icon: None,
            color: None,
            board: false,
            template: None,
            into: None,
            for_routine: false,
        }),
    );
    let private = alice
        .store
        .all()
        .unwrap()
        .into_iter()
        .find(|r| {
            r.payload
                .as_ref()
                .and_then(|p| p.get("fields")?.get("name"))
                .is_some_and(|name| name == "Private")
        })
        .expect("Alice's own list")
        .id;
    assert_eq!(alice.sync(&server), None);
    let now = bob.now();
    bob.run(&server, Event::Lists(Lists::EnsureInbox { now }));
    assert_eq!(bob.sync(&server), None);

    // Bob, offline, renames it; then Alice moves it away and syncs first.
    bob.offline = true;
    let now = bob.now();
    bob.run(
        &server,
        Event::Sync(Sync::Write {
            now,
            record: RecordRef {
                space_id: list.clone(),
                id: task(1),
                key_id: String::new(),
            },
            fields: obj(json!({ "title": "Oat milk" })),
        }),
    );
    assert_eq!(bob.title(&task(1)), Some(json!("Oat milk")));
    let now = alice.now();
    alice.run(
        &server,
        Event::Batch(Batch::Move {
            now,
            ids: vec![task(1)],
            list_id: private.clone(),
            section: None,
            notebook: false,
            members: None,
        }),
    );
    assert_eq!(alice.sync(&server), None);
    assert_eq!(tasks(&alice), [(private.clone(), "Milk".to_owned())]);

    bob.offline = false;
    assert_eq!(bob.sync(&server), None);
    assert_eq!(tasks(&bob), [], "the task is gone for Bob");
    bob.run(
        &server,
        Event::Screens(ScreensEvent::Show {
            key: ScreenKey::Drafts,
        }),
    );
    let shown = drafts_screen(&bob);
    assert_eq!(shown.len(), 1, "{shown:?}");
    let draft = &shown[0];
    assert_eq!(draft.id, task(1));
    assert_eq!(draft.title, "Oat milk");
    assert_eq!(draft.changes, [DraftChange::Title]);
    assert_eq!(
        draft.list.as_ref().map(|l| l.name.as_str()),
        Some("Groceries")
    );

    // Alice's device sends the list's history a while after the move (`HISTORY_HOLD_MS`): from
    // then on the draft says she moved it. It stays over the syncs of both, and she never gets
    // his rename.
    alice.clock.advance(ensydo_kernel::history::HISTORY_HOLD_MS);
    assert_eq!(alice.sync(&server), None);
    assert_eq!(bob.sync(&server), None);
    let shown = drafts_screen(&bob);
    assert_eq!(shown.len(), 1, "{shown:?}");
    assert_eq!(shown[0].title, "Oat milk");
    let fate = &shown[0].fate;
    assert!(fate.moved && fate.by.is_some(), "{fate:?}");
    assert_eq!(fate.to, None, "a list Bob can't see isn't named");
    assert_eq!(tasks(&alice), [(private.clone(), "Milk".to_owned())]);

    let now = bob.now();
    bob.run(
        &server,
        Event::History(History::RestoreDraft {
            now,
            id: task(1),
            inbox: String::new(),
        }),
    );
    assert_eq!(drafts_screen(&bob), []);
    let restored = (list, "Oat milk".to_owned());
    assert_eq!(tasks(&bob), std::slice::from_ref(&restored));
    assert_eq!(bob.sync(&server), None);
    assert_eq!(alice.sync(&server), None);
    let mut both = vec![(private, "Milk".to_owned()), restored];
    both.sort();
    assert_eq!(tasks(&alice), both);
    assert!(bob.warnings.is_empty(), "{:?}", bob.warnings);
}

/// Writes fields of a record and sends them.
fn put(server: &Server, phone: &mut Phone, space: &str, id: &str, fields: Value) {
    let now = phone.now();
    let write = ensydo_core::features::sync::Event::Write {
        now,
        record: ensydo_kernel::sync::engine::RecordRef {
            space_id: space.to_owned(),
            id: id.to_owned(),
            key_id: String::new(),
        },
        fields: obj(fields),
    };
    assert_eq!(phone.sync_call(server, write), None);
    assert_eq!(phone.sync(server), None);
}

/// The server's word on someone's role in a list ("" when they aren't in it).
fn role_on_server(server: &Server, user: &str, space: &str) -> String {
    let who = format!("where user_id = '{user}' and space_id = '{space}'");
    if server.count(&format!("select count(*) from space_members {who}")) == 0 {
        return String::new();
    }
    server.text(&format!("select role::text from space_members {who}"))
}

/// Alice's shared area with a list in it, Bob in both; then the list gets `put_away`
/// (`archivedAt` or `deletedAt`; none: it stays as it is).
fn area_with_a_list(server: &Server, put_away: Option<&str>) -> (Phone, Phone, String, String) {
    let clock = Clock::new();
    let mut alice = sign_up(server, &clock, "alice");
    let (area, list) = make_area_with_placed_list(server, &mut alice, "alice");
    open(server, &mut alice);
    assert_eq!(alice.sync(server), None);
    let mut bob = sign_up(server, &clock, "bob");
    open(server, &mut bob);
    let out = invite(server, &mut alice, &area, "bob", None);
    assert!(matches!(out, Outcome::Invited { .. }), "{out:?}");
    let inv = invitation(server, &mut bob);
    let out = accept(server, &mut bob, &inv.share_id);
    assert!(matches!(out, Outcome::Joined { .. }), "{out:?}");
    settle(server, &mut [&mut alice, &mut bob]);
    assert_eq!(role_on_server(server, &bob.user_id, &list), "editor");
    if let Some(field) = put_away {
        let at = json!({ field: "2026-01-01T00:00:00.000Z" });
        put(server, &mut alice, &list, &list, at);
        settle(server, &mut [&mut alice, &mut bob]);
    }
    (alice, bob, area, list)
}

/// Everyone syncs, takes what was sent to them and does the housekeeping, a few times over.
fn settle(server: &Server, phones: &mut [&mut Phone]) {
    for _ in 0..3 {
        for phone in phones.iter_mut() {
            assert_eq!(phone.sync(server), None);
            let now = phone.now();
            phone.sharing(server, &SharingEvent::ReceiveShares { now, ask: None });
            let now = phone.now();
            phone.sharing(server, &SharingEvent::Refresh { now });
        }
    }
}

const PUT_AWAY: [Option<&str>; 3] = [None, Some("archivedAt"), Some("deletedAt")];

#[test]
fn removing_someone_from_an_area_covers_every_list_in_it() {
    for put_away in PUT_AWAY {
        let Some(server) = Server::start_discoverable() else {
            return;
        };
        let (mut alice, mut bob, area, list) = area_with_a_list(&server, put_away);
        let before = key_version(&alice, &list);
        let event = SharingEvent::Remove {
            now: alice.now(),
            list: area.clone(),
            user: bob.user_id.clone(),
        };
        let out = alice.sharing(&server, &event);
        assert_eq!(out, removed());
        settle(&server, &mut [&mut alice]);
        assert_eq!(role_on_server(&server, &bob.user_id, &area), "");
        assert_eq!(
            role_on_server(&server, &bob.user_id, &list),
            "",
            "{put_away:?}"
        );
        assert!(key_version(&alice, &list) > before, "{put_away:?}");
        let title = json!({ "title": "Bread", "order": "a1" });
        put(&server, &mut alice, &list, &task(9), title);
        let _ = bob.sync(&server);
        assert_eq!(bob.title(&task(9)), None, "{put_away:?}");
    }
}

#[test]
fn leaving_an_area_leaves_every_list_in_it() {
    for put_away in PUT_AWAY {
        let Some(server) = Server::start_discoverable() else {
            return;
        };
        let (_alice, mut bob, area, list) = area_with_a_list(&server, put_away);
        let event = SharingEvent::Leave {
            now: bob.now(),
            list: area.clone(),
        };
        assert_eq!(bob.sharing(&server, &event), Outcome::Left);
        assert_eq!(role_on_server(&server, &bob.user_id, &area), "");
        assert_eq!(
            role_on_server(&server, &bob.user_id, &list),
            "",
            "{put_away:?}"
        );
    }
}

#[test]
fn a_new_role_in_an_area_goes_for_every_list_in_it() {
    for put_away in PUT_AWAY {
        let Some(server) = Server::start_discoverable() else {
            return;
        };
        let (mut alice, bob, area, list) = area_with_a_list(&server, put_away);
        let event = SharingEvent::SetRole {
            now: alice.now(),
            list: area.clone(),
            user: bob.user_id.clone(),
            role: Role::Viewer,
        };
        assert_eq!(alice.sharing(&server, &event), Outcome::RoleSet);
        assert_eq!(role_on_server(&server, &bob.user_id, &area), "viewer");
        assert_eq!(
            role_on_server(&server, &bob.user_id, &list),
            "viewer",
            "{put_away:?}"
        );
    }
}

#[test]
fn handing_an_area_on_takes_every_list_in_it_along() {
    for put_away in PUT_AWAY {
        let Some(server) = Server::start_discoverable() else {
            return;
        };
        let (mut alice, bob, area, list) = area_with_a_list(&server, put_away);
        let event = SharingEvent::MakeOwner {
            now: alice.now(),
            list: area.clone(),
            user: bob.user_id.clone(),
        };
        let out = alice.sharing(&server, &event);
        assert_eq!(out, Outcome::OwnerMade { along: 1 }, "{put_away:?}");
        assert_eq!(role_on_server(&server, &bob.user_id, &area), "owner");
        assert_eq!(role_on_server(&server, &bob.user_id, &list), "owner");
    }
}

/// The person was in the list, and is in none of the lists inside it.
fn removed() -> Outcome {
    Outcome::Removed {
        was_member: true,
        still_in: Vec::new(),
    }
}

/// Alice takes Bob out of the area; `cut_off`: her app doesn't get to the list in it.
fn take_out(server: &Server, alice: &mut Phone, bob: &str, area: &str, cut_off: Option<&str>) {
    if let Some(list) = cut_off {
        let path = format!("/spaces/{list}/members/{bob}");
        alice.faults.push((path, Fault::Unsent));
    }
    let event = SharingEvent::Remove {
        now: alice.now(),
        list: area.to_owned(),
        user: bob.to_owned(),
    };
    let out = alice.sharing(server, &event);
    assert!(alice.faults.is_empty(), "the fault didn't hit");
    match cut_off {
        None => assert_eq!(out, removed()),
        Some(_) => assert!(format!("{out:?}").contains("still_in_lists"), "{out:?}"),
    }
}

#[test]
fn a_list_put_away_follows_its_area_once_the_app_opens() {
    for put_away in ["archivedAt", "deletedAt"] {
        let Some(server) = Server::start_discoverable() else {
            return;
        };
        let (mut alice, bob, area, list) = area_with_a_list(&server, Some(put_away));
        take_out(&server, &mut alice, &bob.user_id, &area, Some(&list));
        assert_eq!(role_on_server(&server, &bob.user_id, &list), "editor");
        let before = key_version(&alice, &list);
        settle(&server, &mut [&mut alice]);
        assert_eq!(role_on_server(&server, &bob.user_id, &list), "");
        assert!(key_version(&alice, &list) > before);
        // Once: nothing more to do, and no newer key each time.
        let after = key_version(&alice, &list);
        settle(&server, &mut [&mut alice]);
        assert_eq!(key_version(&alice, &list), after);
    }
}

#[test]
fn someone_invited_to_a_list_on_its_own_stays_when_it_is_put_away() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, area, list) = area_with_a_list(&server, None);
    take_out(&server, &mut alice, &bob.user_id, &area, None);
    settle(&server, &mut [&mut alice, &mut bob]);
    let out = invite(&server, &mut alice, &list, "bob", None);
    assert!(matches!(out, Outcome::Invited { .. }), "{out:?}");
    let inv = invitation(&server, &mut bob);
    let out = accept(&server, &mut bob, &inv.share_id);
    assert!(matches!(out, Outcome::Joined { .. }), "{out:?}");
    settle(&server, &mut [&mut alice, &mut bob]);
    let at = json!({ "archivedAt": "2026-01-01T00:00:00.000Z" });
    put(&server, &mut alice, &list, &list, at);
    settle(&server, &mut [&mut alice, &mut bob]);
    assert_eq!(role_on_server(&server, &bob.user_id, &list), "editor");
}

#[test]
fn someone_in_a_list_stays_when_they_decline_its_area() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let clock = Clock::new();
    let mut alice = sign_up(&server, &clock, "alice");
    let (area, list) = make_area_with_placed_list(&server, &mut alice, "alice");
    open(&server, &mut alice);
    assert_eq!(alice.sync(&server), None);
    let mut bob = sign_up(&server, &clock, "bob");
    open(&server, &mut bob);
    // Bob is in the list on his own, and is invited to its area after that.
    let out = invite(&server, &mut alice, &list, "bob", None);
    assert!(matches!(out, Outcome::Invited { .. }), "{out:?}");
    let inv = invitation(&server, &mut bob);
    let out = accept(&server, &mut bob, &inv.share_id);
    assert!(matches!(out, Outcome::Joined { .. }), "{out:?}");
    settle(&server, &mut [&mut alice, &mut bob]);
    let out = invite(&server, &mut alice, &area, "bob", None);
    assert!(matches!(out, Outcome::Invited { .. }), "{out:?}");
    let inv = invitation(&server, &mut bob);
    let event = SharingEvent::Decline {
        now: bob.now(),
        share_id: inv.share_id,
    };
    bob.sharing(&server, &event);
    settle(&server, &mut [&mut alice, &mut bob]);
    let at = json!({ "archivedAt": "2026-01-01T00:00:00.000Z" });
    put(&server, &mut alice, &list, &list, at);
    settle(&server, &mut [&mut alice, &mut bob]);
    assert_eq!(role_on_server(&server, &bob.user_id, &area), "");
    assert_eq!(role_on_server(&server, &bob.user_id, &list), "editor");
}

#[test]
fn someone_in_a_list_stays_when_it_comes_into_an_area_they_left_before() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, area, list) = area_with_a_list(&server, None);
    // Bob stays in the list when it leaves the area; it comes back after he left the area.
    put(&server, &mut alice, &list, &list, json!({ "parent": null }));
    settle(&server, &mut [&mut alice, &mut bob]);
    take_out(&server, &mut alice, &bob.user_id, &area, None);
    assert_eq!(role_on_server(&server, &bob.user_id, &list), "editor");
    let into = json!({ "parent": area, "archivedAt": "2026-01-01T00:00:00.000Z" });
    put(&server, &mut alice, &list, &list, into);
    settle(&server, &mut [&mut alice, &mut bob]);
    assert_eq!(role_on_server(&server, &bob.user_id, &list), "editor");
}

#[test]
fn removing_someone_from_an_area_says_which_lists_they_are_still_in() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, bob, area, list) = area_with_a_list(&server, None);
    let mut cy = sign_up(&server, &Clock::new(), "cy");
    open(&server, &mut cy);
    let out = invite(&server, &mut alice, &area, "cy", None);
    assert!(matches!(out, Outcome::Invited { .. }), "{out:?}");
    let inv = invitation(&server, &mut cy);
    let out = accept(&server, &mut cy, &inv.share_id);
    assert!(matches!(out, Outcome::Joined { .. }), "{out:?}");
    settle(&server, &mut [&mut alice, &mut cy]);
    // The list alone goes to Cy: from now on only they can take someone out of it.
    let event = SharingEvent::MakeOwner {
        now: alice.now(),
        list: list.clone(),
        user: cy.user_id.clone(),
    };
    let out = alice.sharing(&server, &event);
    assert_eq!(out, Outcome::OwnerMade { along: 0 });
    settle(&server, &mut [&mut alice, &mut cy]);

    let mut remove = |user: &str| {
        let event = SharingEvent::Remove {
            now: alice.now(),
            list: area.clone(),
            user: user.to_owned(),
        };
        match alice.sharing(&server, &event) {
            Outcome::Removed {
                was_member: true,
                still_in,
            } => still_in,
            other => panic!("{other:?}"),
        }
    };
    let still = remove(&bob.user_id);
    assert_eq!(role_on_server(&server, &bob.user_id, &area), "");
    assert_eq!(role_on_server(&server, &bob.user_id, &list), "editor");
    assert_eq!(still.len(), 1, "{still:?}");
    assert_eq!(still[0].id, list);
    assert_eq!(still[0].name, "Projects");
    assert_eq!(still[0].owner_id, cy.user_id);
    assert!(still[0].owner.contains("cy"), "{still:?}");
    // Cy's own list is theirs: nothing to say about it.
    assert_eq!(remove(&cy.user_id), []);
}

/// Bob adds a task whose push reaches the server while its answer gets lost, and Alice renames it.
/// Carol is removed first (a new key, which Bob can't have yet) if `new_key`. Returns Alice, Bob
/// (offline, thinking the task was never sent) and the list.
fn renamed_after_a_lost_answer(server: &Server, new_key: bool) -> (Phone, Phone, String) {
    let (mut alice, mut bob, list) = shared(server);
    let carol = new_key.then(|| joined(server, &mut alice, &list, "carol"));
    assert_eq!(alice.sync(server), None);
    refreshed(&mut alice);
    let now = bob.now();
    bob.run(
        server,
        ensydo_core::Event::Lists(ensydo_core::features::lists::Event::EnsureInbox { now }),
    );
    assert_eq!(bob.sync(server), None);

    bob.faults.push(("/sync/push".into(), Fault::LoseAnswer));
    write_title(server, &mut bob, &list, "Bread");
    let _ = bob.sync(server);
    bob.offline = true;
    assert_eq!(
        bob.store.get(&task(2)).unwrap().unwrap().seq,
        0,
        "Bob knows"
    );

    if let Some(carol) = carol {
        let now = alice.now();
        let out = alice.sharing(
            server,
            &SharingEvent::Remove {
                now,
                list: list.clone(),
                user: carol.user_id.clone(),
            },
        );
        assert_eq!(out, removed());
    }
    assert_eq!(alice.sync(server), None);
    assert_eq!(alice.title(&task(2)), Some(json!("Bread")));
    (alice, bob, list)
}

fn write_title(server: &Server, phone: &mut Phone, list: &str, title: &str) {
    let now = phone.now();
    let write = ensydo_core::features::sync::Event::Write {
        now,
        record: ensydo_kernel::sync::engine::RecordRef {
            space_id: list.to_owned(),
            id: task(2),
            key_id: String::new(),
        },
        fields: obj(json!({ "title": title, "order": "a1" })),
    };
    assert_eq!(phone.sync_call(server, write), None);
    assert_eq!(phone.title(&task(2)), Some(json!(title)));
}

/// Bob moves the task to his inbox.
fn move_to_inbox(server: &Server, bob: &mut Phone, list: &str) {
    let now = bob.now();
    let inbox = bob
        .store
        .all()
        .unwrap()
        .into_iter()
        .find(|r| {
            let fields = r.payload.as_ref().and_then(|p| p.get("fields"));
            fields.is_some_and(|f| f["inbox"] == true)
        })
        .unwrap();
    bob.run(
        server,
        ensydo_core::Event::Batch(ensydo_core::features::batch::Event::Move {
            now,
            ids: vec![task(2)],
            list_id: inbox.id,
            section: None,
            notebook: false,
            members: None,
        }),
    );
    assert!(
        bob.store.get(&task(2)).unwrap().is_none(),
        "still in {list}"
    );
}

/// Bob syncs until he has the list's keys: his moved task has Alice's title, once.
fn has_the_rename(server: &Server, bob: &mut Phone, list: &str) {
    for _ in 0..3 {
        assert_eq!(bob.sync(server), None);
        refreshed(bob);
    }
    let titles: Vec<(bool, Value)> = bob
        .store
        .all()
        .unwrap()
        .into_iter()
        .filter_map(|r| {
            let p = r.payload.filter(|p| p["type"] == "item")?;
            Some((r.space_id == list, p.get("fields")?.get("title")?.clone()))
        })
        .collect();
    assert!(titles.contains(&(false, json!("Rye bread"))), "{titles:?}");
    assert_eq!(titles.len(), 2, "{titles:?}");
    // The original is gone from the shared list.
    assert_eq!(
        server.count(&format!(
            "select count(*) from records where id = '{}' and ciphertext is not null",
            task(2)
        )),
        0
    );
}

/// AfgZ1ESQ: Bob moves a task whose push he never heard back from. What Alice changed in it since
/// is under a key he doesn't have at his next sync: the move's purge waits for it, instead of
/// taking her change with it.
#[test]
fn a_move_after_a_lost_answer_keeps_a_change_under_a_key_that_comes_later() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = renamed_after_a_lost_answer(&server, true);
    write_title(&server, &mut alice, &list, "Rye bread");
    assert_eq!(alice.sync(&server), None);
    move_to_inbox(&server, &mut bob, &list);
    bob.offline = false;
    has_the_rename(&server, &mut bob, &list);
}

/// The same, with Alice's change pulled (and not readable yet) before Bob moves the task.
#[test]
fn a_move_after_a_lost_answer_keeps_a_change_that_waits_for_its_key() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = renamed_after_a_lost_answer(&server, true);
    write_title(&server, &mut alice, &list, "Rye bread");
    assert_eq!(alice.sync(&server), None);
    bob.offline = false;
    // The pull goes through, and nothing after it: neither the keys nor a push.
    for path in ["/shares", "/sync/push", "/shares", "/sync/push"] {
        bob.faults.push((path.into(), Fault::Unavailable));
    }
    let _ = bob.sync(&server);
    let held = bob.store.get(&task(2)).unwrap().unwrap();
    assert!(held.pending.is_some() && held.seq == 0, "{held:?}");
    bob.faults.clear();
    bob.offline = true;
    move_to_inbox(&server, &mut bob, &list);
    bob.offline = false;
    has_the_rename(&server, &mut bob, &list);
}

/// The same without a new key: Alice's change reaches the server between the pull and the purge of
/// Bob's next sync.
#[test]
fn a_move_after_a_lost_answer_keeps_a_change_made_during_its_sync() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = renamed_after_a_lost_answer(&server, false);
    move_to_inbox(&server, &mut bob, &list);
    // (The first push has the copy, the second the purge.)
    let to = list.clone();
    bob.before = Some((
        "/sync/push".into(),
        Box::new(move |server| {
            write_title(server, &mut alice, &to, "Rye bread");
            assert_eq!(alice.sync(server), None);
        }),
    ));
    bob.offline = false;
    has_the_rename(&server, &mut bob, &list);
}

/// AfgZ1ESQ: a task in the trash for 30 days that Alice took out of it, under a key Bob doesn't
/// have yet: his daily clean-up leaves it, instead of deleting it for both.
#[test]
fn the_clean_up_leaves_what_was_restored_under_a_key_that_comes_later() {
    use ensydo_core::Event;
    use ensydo_core::features::{batch, history};
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = shared(&server);
    let carol = joined(&server, &mut alice, &list, "carol");
    assert_eq!(alice.sync(&server), None);
    let ids = vec![task(1)];
    let now = alice.now();
    let trash = batch::Event::Trash {
        now,
        ids: ids.clone(),
    };
    alice.run(&server, Event::Batch(trash));
    assert_eq!(alice.sync(&server), None);
    let clean_up = |bob: &mut Phone| {
        assert_eq!(bob.sync(&server), None);
        let now = bob.now();
        bob.run(&server, Event::History(history::Event::CleanUp { now }));
    };
    // He sees it in the trash, and is away for a month.
    clean_up(&mut bob);
    bob.clock.advance(31 * 86_400_000);

    let event = SharingEvent::Remove {
        now: alice.now(),
        list,
        user: carol.user_id.clone(),
    };
    assert_eq!(alice.sharing(&server, &event), removed());
    let now = alice.now();
    alice.run(&server, Event::Batch(batch::Event::Restore { now, ids }));
    assert_eq!(alice.sync(&server), None);

    for _ in 0..4 {
        bob.faults.push(("/shares".into(), Fault::Unavailable));
    }
    clean_up(&mut bob);
    let held = bob.store.get(&task(1)).unwrap();
    assert!(
        held.as_ref().is_some_and(|r| r.pending.is_some()),
        "{held:?}"
    );
    bob.faults.clear();
    for phone in [&mut bob, &mut alice] {
        for _ in 0..3 {
            assert_eq!(phone.sync(&server), None);
        }
        assert_eq!(phone.title(&task(1)), Some(json!("Milk")));
    }
}

/// A sharing action whose app is closed once it changed `step` things
/// ([`Phone::kill_after_writes`]); the app then starts again. Whether it was cut off.
fn cut_after(
    server: &Server,
    phone: &mut Phone,
    name: &str,
    step: usize,
    event: SharingEvent,
) -> bool {
    let event = ensydo_core::Event::Sharing(event);
    cut_event_after(server, phone, name, step, event)
}

/// [`cut_after`] for any event.
fn cut_event_after(
    server: &Server,
    phone: &mut Phone,
    name: &str,
    step: usize,
    event: ensydo_core::Event,
) -> bool {
    let (_, master) = server.log_in(&Account::of(&email(name), &PW, &phone.user_id));
    phone.kill_after_writes = Some(step);
    phone.run(server, event);
    let cut = phone.killed;
    phone.reopen(master);
    assert_eq!(phone.open(server), None);
    cut
}

/// A sharing action on an area: whether Alice does it (else Bob), and what's sent.
type Action = fn(&Phone, &Phone, &str) -> (bool, SharingEvent);

/// The app is closed after each step of an action on a shared area with a list in it. Afterwards
/// whoever is still in reads what the owner writes, whoever is out doesn't, and nothing that was
/// there is lost; doing the action again finishes it. `then`: Bob's role once it's done.
///
/// Each round has its own server and takes seconds, and there are over a hundred: four at a time,
/// and a test per action.
fn cut_off_anywhere(what: &str, action: Action, then: &str) {
    // Until it isn't cut off any more. A round after that is the whole action once more.
    for first in (0..).step_by(4) {
        let cut: Option<Vec<bool>> = std::thread::scope(|threads| {
            let rounds: Vec<_> = (first..first + 4)
                .map(|step| threads.spawn(move || cut_off_after(step, what, action, then)))
                .collect();
            rounds
                .into_iter()
                .map(|round| round.join().unwrap())
                .collect()
        });
        let Some(cut) = cut else {
            return;
        };
        if let Some(whole) = cut.iter().position(|cut| !cut) {
            assert!(first + whole > 1, "{what}: never cut off halfway");
            break;
        }
    }
}

/// One round of [`cut_off_anywhere`]: whether the action was cut off. None: no test database.
fn cut_off_after(step: usize, what: &str, action: Action, then: &str) -> Option<bool> {
    let server = Server::start_discoverable()?;
    let at = format!("{what}, closed after {step}");
    let (mut alice, mut bob, area, list) = area_with_a_list(&server, None);
    let had = json!({ "title": "Had", "order": "a0" });
    put(&server, &mut alice, &list, &task(5), had);
    settle(&server, &mut [&mut alice, &mut bob]);
    let before = key_version(&alice, &list);

    let (hers, event) = action(&alice, &bob, &area);
    let cut = if hers {
        cut_after(&server, &mut alice, "alice", step, event)
    } else {
        cut_after(&server, &mut bob, "bob", step, event)
    };
    // Writing goes on before anything is put right.
    let title = json!({ "title": "After", "order": "a1" });
    put(&server, &mut alice, &list, &task(9), title);
    settle(&server, &mut [&mut alice, &mut bob]);
    let roles = |server: &Server| {
        let role = |space| role_on_server(server, &bob.user_id, space);
        (role(&area), role(&list))
    };
    let now = roles(&server);
    for role in [&now.0, &now.1] {
        assert!(role == "editor" || role == then, "{at}: {now:?}");
    }
    // Whoever owns the area looks at its people: once it says out, or viewer, so does
    // the list inside. (A list that isn't handed over yet is still shown as Alice's.)
    if what != "hand over" && now.0 == then {
        assert_eq!(now.1, then, "{at}: only the area says so");
    }
    if !cut {
        assert_eq!(now, (then.to_owned(), then.to_owned()), "{at}");
    }
    let read = |phone: &Phone| (phone.title(&task(5)), phone.title(&task(9)));
    let both = (Some(json!("Had")), Some(json!("After")));
    assert_eq!(read(&alice), both, "{at}");
    if now.1.is_empty() {
        assert!(key_version(&alice, &list) > before, "{at}: the old key");
        assert_eq!(read(&bob), (None, None), "{at}");
    } else {
        assert_eq!(read(&bob), both, "{at}");
    }
    // Again, to the end.
    if now != (then.to_owned(), then.to_owned()) {
        // The area handed over, the list inside not: the list is what's left to do.
        let handed = what == "hand over" && now.0 == then;
        let rest = if handed { &list } else { &area };
        let (hers, event) = action(&alice, &bob, rest);
        let out = if hers {
            alice.sharing(&server, &event)
        } else {
            bob.sharing(&server, &event)
        };
        settle(&server, &mut [&mut alice, &mut bob]);
        let role = |space| role_on_server(&server, &bob.user_id, space);
        let ended = (role(&area), role(&list));
        assert_eq!(ended, (then.to_owned(), then.to_owned()), "{at}: {out:?}");
    }
    assert_eq!(read(&alice), both, "{at}");
    assert!(alice.warnings.is_empty(), "{at}: {:?}", alice.warnings);
    assert!(bob.warnings.is_empty(), "{at}: {:?}", bob.warnings);
    Some(cut)
}

#[test]
fn removing_someone_from_an_area_cut_off_anywhere_can_be_done_again() {
    cut_off_anywhere(
        "remove",
        |alice, bob, area| {
            let (list, user) = (area.to_owned(), bob.user_id.clone());
            let now = alice.now();
            (true, SharingEvent::Remove { now, list, user })
        },
        "",
    );
}

#[test]
fn leaving_an_area_cut_off_anywhere_can_be_done_again() {
    cut_off_anywhere(
        "leave",
        |_, bob, area| {
            let (now, list) = (bob.now(), area.to_owned());
            (false, SharingEvent::Leave { now, list })
        },
        "",
    );
}

#[test]
fn a_new_role_in_an_area_cut_off_anywhere_can_be_done_again() {
    cut_off_anywhere(
        "role",
        |alice, bob, area| {
            let (list, user) = (area.to_owned(), bob.user_id.clone());
            let (now, role) = (alice.now(), Role::Viewer);
            let event = SharingEvent::SetRole {
                now,
                list,
                user,
                role,
            };
            (true, event)
        },
        "viewer",
    );
}

#[test]
fn handing_an_area_on_cut_off_anywhere_can_be_done_again() {
    cut_off_anywhere(
        "hand over",
        |alice, bob, area| {
            let (list, user) = (area.to_owned(), bob.user_id.clone());
            let now = alice.now();
            (true, SharingEvent::MakeOwner { now, list, user })
        },
        "owner",
    );
}

/// How far Bob is in a list when an action starts.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Bob {
    Stranger,
    Invited,
    Member,
}

/// The invitations to a list waiting for an answer of this phone's user.
fn waiting(server: &Server, phone: &mut Phone, list: &str) -> Vec<String> {
    let now = phone.now();
    match phone.sharing(server, &SharingEvent::ReceiveShares { now, ask: None }) {
        Outcome::Received { invitations, .. } => {
            let to_it = invitations.into_iter().filter(|i| i.space_id == list);
            to_it.map(|i| i.share_id).collect()
        }
        other => panic!("not received: {other:?}"),
    }
}

/// An invitation, an answer to one, taking someone out or leaving, with the app closed on
/// the way, for a list on its own or an area with a list in it: whoever is in reads what is
/// written afterwards, whoever isn't doesn't, the people sheet says who is, and doing it again
/// finishes it. `hers`: Alice does it; `ends_in`: whether Bob is in at the end.
#[expect(
    clippy::disallowed_methods,
    reason = "a test harness: how many steps it tries is its setting"
)]
fn done_again(what: &'static str, in_area: bool, bob_is: Bob, hers: bool, ends_in: bool) {
    // Inviting to an area is the one that was wrong (AfgZ1ESQ), after a few of its steps only. The
    // others are closed after every third here, and after each with ENSYDO_E2E_EVERY_STEP set.
    let each = what == "invite" && in_area || std::env::var_os("ENSYDO_E2E_EVERY_STEP").is_some();
    let every: usize = if each { 1 } else { 3 };
    // As in [`cut_off_anywhere`]: four rounds at a time.
    for first in (0..).step_by(4) {
        let round =
            move |step: usize| done_again_after(step * every, what, in_area, bob_is, hers, ends_in);
        let cut: Option<Vec<bool>> = std::thread::scope(|threads| {
            let rounds: Vec<_> = (first..first + 4)
                .map(|step| threads.spawn(move || round(step)))
                .collect();
            rounds
                .into_iter()
                .map(|round| round.join().unwrap())
                .collect()
        });
        let Some(cut) = cut else {
            return;
        };
        if cut.contains(&false) {
            break;
        }
    }
}

/// One round of [`done_again`]: whether the action was cut off. None: no test database.
fn done_again_after(
    step: usize,
    what: &str,
    in_area: bool,
    bob_is: Bob,
    hers: bool,
    ends_in: bool,
) -> Option<bool> {
    let server = Server::start_discoverable()?;
    let at = format!("{what}, area {in_area}, closed after {step}");
    let clock = Clock::new();
    let mut alice = sign_up(&server, &clock, "alice");
    let (space, list) = if in_area {
        make_area_with_placed_list(&server, &mut alice, "alice")
    } else {
        let list = make_list(&server, &mut alice, "alice", &task(1), "Milk");
        (list.clone(), list)
    };
    open(&server, &mut alice);
    assert_eq!(alice.sync(&server), None);
    let mut bob = sign_up(&server, &clock, "bob");
    open(&server, &mut bob);
    let had = json!({ "title": "Had", "order": "a0" });
    put(&server, &mut alice, &list, &task(5), had);
    if bob_is != Bob::Stranger {
        let out = invite(&server, &mut alice, &space, "bob", None);
        assert!(matches!(out, Outcome::Invited { .. }), "{at}: {out:?}");
    }
    if bob_is == Bob::Member {
        let share = invitation(&server, &mut bob).share_id;
        let out = accept(&server, &mut bob, &share);
        assert!(matches!(out, Outcome::Joined { .. }), "{at}: {out:?}");
    }
    settle(&server, &mut [&mut alice, &mut bob]);
    let before = key_version(&alice, &list);

    let event = |alice: &Phone, bob: &Phone, share: Option<&String>| {
        let (space, user) = (space.clone(), bob.user_id.clone());
        let now = alice.now();
        let share_id = share.cloned().unwrap_or_default();
        match what {
            "invite" => SharingEvent::Invite {
                now,
                list: space,
                email: email("bob"),
                role: None,
                trusted_fingerprint: None,
            },
            "accept" => SharingEvent::Accept {
                now,
                share_id,
                verified: false,
                expected_fingerprint: None,
                space_id: None,
            },
            "decline" => SharingEvent::Decline { now, share_id },
            "leave" => SharingEvent::Leave { now, list: space },
            _ => SharingEvent::Remove {
                now,
                list: space,
                user,
            },
        }
    };
    let shares = waiting(&server, &mut bob, &space);
    assert_eq!(shares.len(), usize::from(bob_is == Bob::Invited), "{at}");
    let e = event(&alice, &bob, shares.first());
    let cut = if hers {
        cut_after(&server, &mut alice, "alice", step, e)
    } else {
        cut_after(&server, &mut bob, "bob", step, e)
    };
    let title = json!({ "title": "After", "order": "a1" });
    put(&server, &mut alice, &list, &task(9), title);
    settle(&server, &mut [&mut alice, &mut bob]);

    let both = (Some(json!("Had")), Some(json!("After")));
    let read = |phone: &Phone| (phone.title(&task(5)), phone.title(&task(9)));
    // What everyone sees fits who is in.
    let look = |server: &Server, alice: &mut Phone, bob: &mut Phone, when: &str| {
        let role = |s: &str| !role_on_server(server, &bob.user_id, s).is_empty();
        let (outer, inner) = (role(&space), role(&list));
        // Out of an area goes list by list, the area last: until it's done again, the area still
        // names them. The other way round nobody would see that they're in the list.
        let halfway = cut && when == "after" && matches!(what, "remove" | "leave");
        let fits = outer == inner || (halfway && outer);
        assert!(fits, "{at}, {when}: area {outer}, list {inner}");
        assert_eq!(read(alice), both, "{at}, {when}");
        let theirs = if inner { both.clone() } else { (None, None) };
        assert_eq!(read(bob), theirs, "{at}, {when}: Bob in: {inner}");
        if bob_is == Bob::Member && !inner {
            assert!(key_version(alice, &list) > before, "{at}, {when}: old key");
        }
        let (people, invited, _) = members(server, alice, &space);
        let shares = waiting(server, bob, &space);
        let there = |of: &[Member]| of.iter().any(|m| m.id == bob.user_id);
        assert_eq!(there(&people), outer, "{at}, {when}: the sheet's people");
        assert_eq!(there(&invited), !shares.is_empty(), "{at}, {when}: invited");
        (outer, shares)
    };
    let (is_in, shares) = look(&server, &mut alice, &mut bob, "after");
    let done = match what {
        "invite" => shares.len() == 1,
        _ => is_in == ends_in && shares.is_empty(),
    };
    assert!(done || cut, "{at}: it ran to its end, but isn't done");
    if !done {
        let e = event(&alice, &bob, shares.first());
        let out = if hers {
            alice.sharing(&server, &e)
        } else {
            bob.sharing(&server, &e)
        };
        assert!(!matches!(out, Outcome::Failed(_)), "{at}, again: {out:?}");
        settle(&server, &mut [&mut alice, &mut bob]);
    }
    let (is_in, shares) = look(&server, &mut alice, &mut bob, "again");
    assert_eq!(is_in, ends_in, "{at}, again");
    assert_eq!(shares.len(), usize::from(what == "invite"), "{at}, again");
    if let Some(share) = shares.first() {
        let out = accept(&server, &mut bob, share);
        assert!(matches!(out, Outcome::Joined { .. }), "{at}: {out:?}");
        settle(&server, &mut [&mut alice, &mut bob]);
        assert!(look(&server, &mut alice, &mut bob, "joined").0, "{at}");
    }
    // Whoever is out can be invited (again) and is in then.
    if what != "invite" && !ends_in {
        let out = invite(&server, &mut alice, &space, "bob", None);
        assert!(matches!(out, Outcome::Invited { .. }), "{at}: {out:?}");
        let share = invitation(&server, &mut bob).share_id;
        let out = accept(&server, &mut bob, &share);
        assert!(matches!(out, Outcome::Joined { .. }), "{at}: {out:?}");
        settle(&server, &mut [&mut alice, &mut bob]);
        assert_eq!(read(&bob), both, "{at}: back in");
    }
    assert!(alice.warnings.is_empty(), "{at}: {:?}", alice.warnings);
    assert!(bob.warnings.is_empty(), "{at}: {:?}", bob.warnings);
    Some(cut)
}

#[test]
fn an_invitation_cut_off_anywhere_is_done_again_for_a_list() {
    done_again("invite", false, Bob::Stranger, true, false);
}

#[test]
fn an_invitation_cut_off_anywhere_is_done_again_for_an_area() {
    done_again("invite", true, Bob::Stranger, true, false);
}

#[test]
fn an_accepted_invitation_cut_off_anywhere_is_done_again_for_a_list() {
    done_again("accept", false, Bob::Invited, false, true);
}

#[test]
fn an_accepted_invitation_cut_off_anywhere_is_done_again_for_an_area() {
    done_again("accept", true, Bob::Invited, false, true);
}

#[test]
fn a_declined_invitation_cut_off_anywhere_is_done_again_for_a_list() {
    done_again("decline", false, Bob::Invited, false, false);
}

#[test]
fn a_declined_invitation_cut_off_anywhere_is_done_again_for_an_area() {
    done_again("decline", true, Bob::Invited, false, false);
}

#[test]
fn a_withdrawn_invitation_cut_off_anywhere_is_done_again_for_a_list() {
    done_again("withdraw", false, Bob::Invited, true, false);
}

#[test]
fn a_withdrawn_invitation_cut_off_anywhere_is_done_again_for_an_area() {
    done_again("withdraw", true, Bob::Invited, true, false);
}

#[test]
fn a_removal_cut_off_anywhere_is_done_again_for_a_list() {
    done_again("remove", false, Bob::Member, true, false);
}

#[test]
fn a_removal_cut_off_anywhere_is_done_again_for_an_area() {
    done_again("remove", true, Bob::Member, true, false);
}

#[test]
fn leaving_cut_off_anywhere_is_done_again_for_a_list() {
    done_again("leave", false, Bob::Member, false, false);
}

#[test]
fn leaving_cut_off_anywhere_is_done_again_for_an_area() {
    done_again("leave", true, Bob::Member, false, false);
}

/// Puts a list into an area in this user's sidebar only.
fn place_in_area(server: &Server, phone: &mut Phone, name: &str, list: &str, area: &str) {
    let account = Account::of(&email(name), &PW, &phone.user_id);
    let (_, master) = server.log_in(&account);
    let store: SqliteStore = open_store(&phone.path, &phone.key);
    let shell = Quiet {
        clock: phone.clock.clone(),
        warnings: RefCell::new(Vec::new()),
    };
    let options = Options {
        user_id: phone.user_id.clone(),
        master_key: Some(master),
        history_hold_ms: None,
        via: None,
    };
    server.rt.block_on(async {
        let engine = SyncEngine::create(store, Offline, shell, options)
            .await
            .unwrap();
        ensydo_kernel::sharing::set_placement(&engine, list, Some(area))
            .await
            .unwrap();
    });
    phone.store = open_store(&phone.path, &phone.key);
}

/// Finishing an invitation to an area that was cut off on the way never invites someone to what
/// they were taken out of in between: the area, or one of the lists in it.
#[test]
fn an_invitation_finished_later_invites_nobody_taken_out_since() {
    // How many of the three invitations (the area, then its lists) go out before the app closes.
    for sent in [1, 2] {
        // As in [`cut_off_anywhere`]: four rounds at a time.
        for first in (0..).step_by(4) {
            let rounds: Option<Vec<(bool, bool)>> = std::thread::scope(|threads| {
                let rounds: Vec<_> = (first..first + 4)
                    .map(|step| threads.spawn(move || taken_out_since(step, sent)))
                    .collect();
                rounds
                    .into_iter()
                    .map(|round| round.join().unwrap())
                    .collect()
            });
            let Some(rounds) = rounds else {
                return;
            };
            if rounds.iter().any(|(_, checked)| *checked) {
                break;
            }
            assert!(rounds.iter().all(|(cut, _)| *cut), "never {sent} sent");
        }
    }
}

/// One round of it, closed after `step`: whether the app was, and whether exactly `sent` were
/// out then, so that there was something to check. None: no test database.
fn taken_out_since(step: usize, sent: usize) -> Option<(bool, bool)> {
    let server = Server::start_discoverable()?;
    let clock = Clock::new();
    let mut alice = sign_up(&server, &clock, "alice");
    let (area, one) = make_area_with_placed_list(&server, &mut alice, "alice");
    let two = make_list(&server, &mut alice, "alice", &task(1), "Milk");
    place_in_area(&server, &mut alice, "alice", &two, &area);
    open(&server, &mut alice);
    assert_eq!(alice.sync(&server), None);
    let mut bob = sign_up(&server, &clock, "bob");
    open(&server, &mut bob);
    let event = SharingEvent::Invite {
        now: alice.now(),
        list: area.clone(),
        email: email("bob"),
        role: None,
        trusted_fingerprint: None,
    };
    let cut = cut_after(&server, &mut alice, "alice", step, event);
    let user = bob.user_id.clone();
    let invited = |space: &str| {
        let who = format!("to_user = '{user}' and space_id = '{space}'");
        let sql = format!("select count(*) from space_shares where kind = 'invite' and {who}");
        server.count(&sql) > 0
    };
    let now = [&area, &one, &two].map(|l| invited(l));
    if now.iter().filter(|i| **i).count() != sent {
        return Some((cut, false));
    }
    assert!(cut && now[0], "{now:?}");
    let out_of = match now {
        [_, false, false] => &area,
        [_, true, false] => &one,
        _ => &two,
    };
    let event = SharingEvent::Remove {
        now: alice.now(),
        list: out_of.clone(),
        user: user.clone(),
    };
    let out = alice.sharing(&server, &event);
    assert!(!matches!(out, Outcome::Failed(_)), "{out:?}");
    settle(&server, &mut [&mut alice, &mut bob]);
    // Out of the area: no list in it either. Out of one list: only the other one's sent.
    let expected = [&area, &one, &two].map(|l| sent == 2 && l != out_of);
    assert_eq!([&area, &one, &two].map(|l| invited(l)), expected);
    Some((cut, true))
}

/// Bob removes `agent`, who owns `list`: the account is gone and the list his.
fn remove_agent(server: &Server, bob: &mut Phone, agent: &Phone, list: &str) {
    server.exec(&format!(
        "update users set owner_id = '{}', role = 'user' where id = '{}'",
        bob.user_id, agent.user_id
    ));
    let event = ensydo_core::Event::Access(ensydo_core::features::access::Event::RemoveAgent {
        now: bob.now(),
        agent: agent.user_id.clone(),
    });
    drive(server, bob, event, |_, _, _| {});
    let gone = format!("select count(*) from users where id = '{}'", agent.user_id);
    assert_eq!(server.count(&gone), 0, "the agent is still there");
    assert_eq!(role_on_server(server, &bob.user_id, list), "owner");
}

/// An agent made a list and shares it with its person, who removes the agent: the list is the
/// person's now, with a key the agent never had.
#[test]
fn removing_an_agent_leaves_its_person_the_list_it_owned() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    // (Alice plays the agent: the server knows one by its owner.)
    let (mut agent, mut bob, list) = shared(&server);
    let mut carol = joined(&server, &mut agent, &list, "carol");
    assert_eq!(agent.sync(&server), None);
    assert_eq!(bob.sync(&server), None);
    refreshed(&mut bob);
    let version = key_version(&bob, &list);
    remove_agent(&server, &mut bob, &agent, &list);

    // What's written from now on is under a key the agent never had, which Carol gets.
    for _ in 0..2 {
        assert_eq!(bob.sync(&server), None);
        let now = bob.now();
        bob.sharing(&server, &SharingEvent::Refresh { now });
    }
    assert!(key_version(&bob, &list) > version);
    write_title(&server, &mut bob, &list, "Oat milk");
    assert_eq!(bob.sync(&server), None);
    for _ in 0..2 {
        assert_eq!(carol.sync(&server), None);
    }
    assert_eq!(carol.title(&task(2)), Some(json!("Oat milk")));
}

/// The agent gave its list a new key and wrote under it, and Bob's app hasn't fetched either when
/// he removes the agent: what it wrote is still his to read, also when he could only read there.
#[test]
fn removing_an_agent_keeps_what_it_wrote_under_a_key_not_fetched_yet() {
    for role in ["editor", "viewer"] {
        let Some(server) = Server::start_discoverable() else {
            return;
        };
        removed_with_a_key_waiting(&server, role);
    }
}

fn removed_with_a_key_waiting(server: &Server, role: &str) {
    let (mut agent, mut bob, list) = shared(server);
    let mut carol = joined(server, &mut agent, &list, "carol");
    server.exec(&format!(
        "update space_members set role = '{role}' where space_id = '{list}' and user_id = '{}'",
        bob.user_id
    ));
    assert_eq!(agent.sync(server), None);
    assert_eq!(bob.sync(server), None);
    let now = carol.now();
    let leave = SharingEvent::Leave {
        now,
        list: list.clone(),
    };
    assert_eq!(carol.sharing(server, &leave), Outcome::Left);
    assert_eq!(agent.sync(server), None);
    assert_eq!(key_version(&agent, &list), 2, "the agent made no new key");
    write_title(server, &mut agent, &list, "Oat milk");
    assert_eq!(agent.sync(server), None);
    assert_eq!(key_version(&bob, &list), 1);

    remove_agent(server, &mut bob, &agent, &list);
    for _ in 0..2 {
        assert_eq!(bob.sync(server), None);
    }
    assert_eq!(bob.title(&task(2)), Some(json!("Oat milk")), "{role}");
    assert_eq!(key_version(&bob, &list), 3);
}

/// A phone whose app is closed: a new core over its store, with no screen shown, as the native
/// app's background sync opens one.
fn closed(server: &Server, phone: &mut Phone, name: &str) {
    let (_, master) = server.log_in(&Account::of(&email(name), &PW, &phone.user_id));
    phone.reopen(master);
    assert_eq!(phone.open(server), None);
}

/// The background sync's step after its sync ([`SharingEvent::TakeKeys`]).
fn take_keys(server: &Server, phone: &mut Phone) -> Outcome {
    let now = phone.now();
    phone.sharing(server, &SharingEvent::TakeKeys { now })
}

/// The key versions of `list` that wait on the server for `phone`'s user.
fn keys_waiting(server: &Server, phone: &Phone, list: &str) -> i64 {
    server.count(&format!(
        "select count(*) from space_shares where space_id = '{list}' and kind = 'key' \
         and to_user = '{}'",
        phone.user_id
    ))
}

/// The key version `user` says they hold in `list`, as `phone` has it.
fn said(phone: &Phone, list: &str, user: &str) -> Option<u64> {
    let all = phone.store.all().unwrap().into_iter();
    all.filter(|r| r.space_id == list)
        .filter_map(|r| r.payload)
        .filter(|p| p["type"] == "member" && p["fields"]["user"] == json!(user))
        .filter_map(|p| p["fields"]["keyVersion"].as_u64())
        .max()
}

/// Bob's app is closed; Alice takes Carol out, so the list has a new key, and adds "Bread" under
/// it. Bob's next sync alone doesn't show it: his key waits on the server.
fn new_key_while_closed(server: &Server) -> (Phone, Phone, String) {
    let (mut alice, mut bob, list) = shared(server);
    let carol = joined(server, &mut alice, &list, "carol");
    assert_eq!(bob.sync(server), None);
    closed(server, &mut bob, "bob");
    let event = SharingEvent::Remove {
        now: alice.now(),
        list: list.clone(),
        user: carol.user_id.clone(),
    };
    assert_eq!(alice.sharing(server, &event), removed());
    write_title(server, &mut alice, &list, "Bread");
    assert_eq!(alice.sync(server), None);
    assert_eq!(bob.sync(server), None);
    assert_eq!(bob.title(&task(1)), Some(json!("Milk")));
    assert_eq!(bob.title(&task(2)), None);
    assert!(keys_waiting(server, &bob, &list) > 0);
    (alice, bob, list)
}

/// FzAguOUx: with the app closed, the background sync takes a list's new key too: what's written
/// under it shows, and the list says that he holds it. An invitation waits for the open app.
#[test]
fn a_closed_app_takes_a_lists_new_key() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = new_key_while_closed(&server);
    let mut dan = sign_up(&server, &alice.clock.clone(), "dan");
    let other = make_list(&server, &mut dan, "dan", &task(7), "Tent");
    open(&server, &mut dan);
    assert_eq!(dan.sync(&server), None);
    let out = invite(&server, &mut dan, &other, "bob", None);
    assert!(matches!(out, Outcome::Invited { .. }), "{out:?}");

    assert_eq!(bob.sync(&server), None);
    assert_eq!(
        take_keys(&server, &mut bob),
        Outcome::KeysTaken { lists: 1 }
    );
    assert_eq!(key_version(&bob, &list), 2);
    assert_eq!(bob.title(&task(2)), Some(json!("Bread")));
    assert_eq!(keys_waiting(&server, &bob, &list), 0);
    // The owner hears it without Bob opening the app.
    assert_eq!(alice.sync(&server), None);
    assert_eq!(said(&alice, &list, &bob.user_id), Some(2));
    // Dan's invitation: neither joined nor answered.
    assert_eq!(role_on_server(&server, &bob.user_id, &other), "");
    assert_eq!(invitation(&server, &mut bob).space_id, other);
    // Nothing more to take.
    assert_eq!(
        take_keys(&server, &mut bob),
        Outcome::KeysTaken { lists: 0 }
    );
    assert!(bob.warnings.is_empty(), "{:?}", bob.warnings);
}

/// With nothing waiting, as on nearly every run, the shares aren't asked for.
#[test]
fn a_closed_app_asks_for_keys_only_when_something_waits() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (_alice, mut bob, _list) = shared(&server);
    closed(&server, &mut bob, "bob");
    assert_eq!(bob.sync(&server), None);
    let now = bob.now();
    let mut asked = Vec::new();
    drive(
        &server,
        &mut bob,
        ensydo_core::Event::Sharing(SharingEvent::TakeKeys { now }),
        |_, method, path| asked.push(format!("{method} {path}")),
    );
    assert_eq!(asked, Vec::<String>::new());
}

/// Closed at any point on the way (the app opens, Android stops the job): the next run does the
/// rest, and nothing that showed before is gone meanwhile.
#[test]
fn a_closed_app_cut_off_anywhere_takes_the_key_the_next_time() {
    let mut whole = false;
    for step in 0..60 {
        let Some(server) = Server::start_discoverable() else {
            return;
        };
        let (mut alice, mut bob, list) = new_key_while_closed(&server);
        let now = bob.now();
        let event = SharingEvent::TakeKeys { now };
        let cut = cut_after(&server, &mut bob, "bob", step, event);
        assert_eq!(bob.title(&task(1)), Some(json!("Milk")), "{step}");
        assert_eq!(bob.sync(&server), None);
        let out = take_keys(&server, &mut bob);
        assert!(matches!(out, Outcome::KeysTaken { .. }), "{step}: {out:?}");
        assert_eq!(bob.title(&task(2)), Some(json!("Bread")), "{step}");
        assert_eq!(keys_waiting(&server, &bob, &list), 0, "{step}");
        assert_eq!(alice.sync(&server), None);
        assert_eq!(said(&alice, &list, &bob.user_id), Some(2), "{step}");
        if !cut {
            assert!(step > 3, "never cut off halfway");
            whole = true;
            break;
        }
    }
    assert!(whole, "cut off every time");
}

/// The server not answering, or its answer lost: an error, and the next run takes the key.
#[test]
fn a_closed_app_takes_the_key_after_a_failed_request() {
    for path in ["/shares", "/sync/push", "/accept"] {
        for fault in [Fault::Unavailable, Fault::LoseAnswer, Fault::Unsent] {
            let Some(server) = Server::start_discoverable() else {
                return;
            };
            let (_alice, mut bob, list) = new_key_while_closed(&server);
            bob.faults.push((path.into(), fault));
            let out = take_keys(&server, &mut bob);
            assert!(bob.faults.is_empty(), "{path} was never asked");
            assert!(matches!(out, Outcome::Failed(_)), "{path}: {out:?}");
            assert_eq!(bob.sync(&server), None);
            let out = take_keys(&server, &mut bob);
            assert!(matches!(out, Outcome::KeysTaken { .. }), "{path}: {out:?}");
            assert_eq!(bob.title(&task(2)), Some(json!("Bread")), "{path}");
            assert_eq!(keys_waiting(&server, &bob, &list), 0, "{path}");
        }
    }
}

/// By the open app's rules: a key that isn't from the list's owner stays on the server and isn't
/// stored, one that doesn't open is declined.
#[test]
fn a_closed_app_takes_a_key_only_from_the_lists_owner() {
    for stays in [true, false] {
        let Some(server) = Server::start_discoverable() else {
            return;
        };
        let (mut alice, mut bob, list) = new_key_while_closed(&server);
        let dan = joined(&server, &mut alice, &list, "dan");
        let change = if stays {
            format!("from_user = '{}'", dan.user_id)
        } else {
            "sealed = overlay(sealed placing 'AAAAAAAA' from 40)".to_owned()
        };
        let before = keys_waiting(&server, &bob, &list);
        server.exec(&format!(
            "update space_shares set {change} where space_id = '{list}' and kind = 'key' \
             and to_user = '{}'",
            bob.user_id
        ));
        assert_eq!(bob.sync(&server), None);
        assert_eq!(
            take_keys(&server, &mut bob),
            Outcome::KeysTaken { lists: 0 }
        );
        assert_eq!(key_version(&bob, &list), 1, "{change}");
        assert_eq!(bob.title(&task(1)), Some(json!("Milk")));
        let left = if stays { before } else { 0 };
        assert_eq!(keys_waiting(&server, &bob, &list), left, "{change}");
    }
}

/// A viewer takes it too; they can't write in the list, so nothing is written there for them, also
/// when only the sync that comes with the key tells them that they're a viewer now.
#[test]
fn a_viewers_closed_app_takes_a_lists_new_key() {
    for told_before in [true, false] {
        let Some(server) = Server::start_discoverable() else {
            return;
        };
        let (mut alice, mut bob, list) = new_key_while_closed(&server);
        let event = SharingEvent::SetRole {
            now: alice.now(),
            list: list.clone(),
            user: bob.user_id.clone(),
            role: Role::Viewer,
        };
        assert_eq!(alice.sharing(&server, &event), Outcome::RoleSet);
        if told_before {
            assert_eq!(bob.sync(&server), None);
        }
        let before = said(&bob, &list, &bob.user_id);
        assert_ne!(before, Some(2));
        assert_eq!(
            take_keys(&server, &mut bob),
            Outcome::KeysTaken { lists: 1 }
        );
        assert_eq!(bob.title(&task(2)), Some(json!("Bread")));
        assert_eq!(said(&bob, &list, &bob.user_id), before, "{told_before}");
        assert_eq!(keys_waiting(&server, &bob, &list), 0);
        assert_eq!(bob.sync(&server), None);
        assert!(bob.warnings.is_empty(), "{:?}", bob.warnings);
    }
}

/// What came in with the key is told like what the sync itself brings: a task Alice assigned to
/// Bob under a key his closed app didn't have.
#[test]
fn a_task_that_comes_with_the_key_is_told() {
    use ensydo_core::screens::{Event as ScreensEvent, Screen, ScreenKey};
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = new_key_while_closed(&server);
    let task_for_bob = json!({
        "title": "Post", "order": "a2", "assignee": bob.user_id, "assignedBy": alice.user_id,
    });
    put(&server, &mut alice, &list, &task(3), task_for_bob);
    // (`follow` without the invitations: a background core shows none.)
    let now = bob.now();
    let start = ScreensEvent::Start {
        now,
        zone: "Europe/Berlin".into(),
        me: Some(bob.user_id.clone()),
        inbox_name: "Inbox".into(),
        language: ensydo_core::screens::Language {
            language: "en".into(),
            day_first: true,
        },
        week_starts_on: None,
        server: None,
        email: Some(email("bob")),
    };
    bob.run(&server, ensydo_core::Event::Screens(start));
    assert_eq!(bob.sync(&server), None);
    let out = take_keys(&server, &mut bob);
    assert_eq!(out, Outcome::KeysTaken { lists: 1 });
    let show = ScreensEvent::Show {
        key: ScreenKey::Notices,
    };
    bob.run(&server, ensydo_core::Event::Screens(show));
    match bob.core.screen(&ScreenKey::Notices) {
        Some(Screen::Notices(n)) => {
            assert!(n.events.iter().any(|e| e.task_id == task(3)), "{n:?}");
        }
        other => panic!("{other:?}"),
    }
}

/// Alice's new group, with `lists` shared with it: its id.
fn make_group(server: &Server, alice: &mut Phone, name: &str, lists: &[&String]) -> String {
    let now = alice.now();
    let name = name.to_owned();
    let out = alice.groups(server, GroupsEvent::Create { now, name });
    let GroupsOutcome::Created { id } = out else {
        panic!("no group: {out:?}");
    };
    for list in lists {
        let now = alice.now();
        let (group, list) = (id.clone(), (*list).clone());
        let out = alice.groups(server, GroupsEvent::Share { now, group, list });
        assert_eq!(out, GroupsOutcome::Done);
    }
    id
}

fn invite_to_group(server: &Server, from: &mut Phone, group: &str, to: &str) {
    let now = from.now();
    let event = GroupsEvent::Invite {
        now,
        group: group.to_owned(),
        email: email(to),
        trusted_fingerprint: None,
    };
    let out = from.groups(server, event);
    assert!(matches!(out, GroupsOutcome::Invited { .. }), "{out:?}");
}

/// The invitations as `phone`'s app shows them now.
fn invitations_screen(phone: &Phone) -> InvitationsScreen {
    use ensydo_core::screens::{Screen, ScreenKey};
    match phone.core.screen(&ScreenKey::Invitations) {
        Some(Screen::Invitations(s)) => (**s).clone(),
        other => panic!("not the invitations: {other:?}"),
    }
}

/// The one invitation to a group `phone`'s app shows.
fn group_row(phone: &Phone) -> GroupInvitationRow {
    let mut rows = invitations_screen(phone).groups;
    assert_eq!(rows.len(), 1, "{rows:?}");
    rows.remove(0)
}

/// The one request to join a group `phone`'s app shows.
fn group_request(phone: &Phone) -> RequestRow {
    let mut rows = invitations_screen(phone).group_requests;
    assert_eq!(rows.len(), 1, "{rows:?}");
    rows.remove(0)
}

/// Accept on that row: what the app sends.
fn yes(phone: &Phone, row: &GroupInvitationRow) -> GroupsEvent {
    GroupsEvent::AcceptInvitation {
        now: phone.now(),
        invite: row.invite_id.clone(),
        group: row.group_id.clone(),
        expected_fingerprint: row.fingerprint.clone(),
        key_changed: row.key_changed,
    }
}

fn no(phone: &Phone, row: &GroupInvitationRow) -> GroupsEvent {
    GroupsEvent::DeclineInvitation {
        now: phone.now(),
        invite: row.invite_id.clone(),
    }
}

fn in_group(server: &Server, group: &str, phone: &Phone) -> bool {
    server.count(&format!(
        "select count(*) from group_members where group_id = '{group}' and user_id = '{}'",
        phone.user_id
    )) == 1
}

/// The records of type `kind` on `phone`.
fn records_of(phone: &Phone, kind: &str) -> Vec<Obj> {
    let records = phone.store.all().unwrap().into_iter();
    records
        .filter_map(|r| r.payload)
        .filter(|p| p.get("type") == Some(&json!(kind)))
        .collect()
}

/// Every key `phone` has, by its record: the space it's for, and the key.
fn keys_of(phone: &Phone) -> BTreeMap<String, (Value, Value)> {
    let records = phone.store.all().unwrap().into_iter();
    records
        .filter_map(|r| Some((r.id, r.payload?)))
        .filter(|(_, p)| p.get("type") == Some(&json!("key")))
        .map(|(id, p)| (id, (p["spaceId"].clone(), p["key"].clone())))
        .collect()
}

/// Whether `phone` has taken a key of the list.
fn has_key(phone: &Phone, list: &str) -> bool {
    let keys = records_of(phone, "key");
    keys.iter().any(|k| k.get("spaceId") == Some(&json!(list)))
}

/// Alice's list shared with her group Family, Bob invited to it, his app on screen:
/// (Alice, Bob, list, group).
fn invited_to_group(server: &Server) -> (Phone, Phone, String, String) {
    let (mut alice, mut bob, list) = start(server);
    let group = make_group(server, &mut alice, "Family", &[&list]);
    invite_to_group(server, &mut alice, &group, "bob");
    follow(server, &mut bob, "bob");
    (alice, bob, list, group)
}

/// rNpPj5zm: one yes joins the group and the list that comes with it, which is there at once.
// @feature:share.groups
#[test]
fn an_accepted_group_invitation_brings_its_lists() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (alice, mut bob, list, group) = invited_to_group(&server);
    let row = group_row(&bob);
    assert_eq!(row.group.as_deref(), Some("Family"));
    assert_eq!(
        (row.lists, row.key_changed, row.can_accept),
        (1, false, true)
    );
    assert_eq!(row.group_id, group);
    let out = bob.groups(&server, yes(&bob, &row));
    assert_eq!(out, GroupsOutcome::Done);
    assert!(in_group(&server, &group, &bob));
    assert_eq!(role_on_server(&server, &bob.user_id, &list), "editor");
    assert_eq!(bob.title(&task(1)), Some(json!("Milk")), "no sync needed");
    assert!(invitations_screen(&bob).groups.is_empty());
    // Nobody compared a code: Alice's key is kept, not vouched for.
    let contacts = records_of(&bob, "contact");
    assert_eq!(contacts.len(), 1, "{contacts:?}");
    assert_ne!(
        contacts[0]["fields"].get("verified"),
        Some(&json!(true)),
        "nobody compared it"
    );
    // The same yes again (a second tap): it's gone, and he is in as before.
    let out = bob.groups(&server, yes(&bob, &row));
    assert_eq!(out, GroupsOutcome::Gone);
    assert!(in_group(&server, &group, &bob));
    assert!(alice.warnings.is_empty(), "{:?}", alice.warnings);
    assert!(bob.warnings.is_empty(), "{:?}", bob.warnings);
}

/// Declined, and declined again (his other phone still showed it): it's gone, no error.
#[test]
fn a_group_invitation_is_declined_twice() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (_alice, mut bob, list, group) = invited_to_group(&server);
    let row = group_row(&bob);
    for _ in 0..2 {
        let out = bob.groups(&server, no(&bob, &row));
        assert_eq!(out, GroupsOutcome::Done);
        assert!(invitations_screen(&bob).groups.is_empty());
    }
    assert!(!in_group(&server, &group, &bob));
    assert!(!has_key(&bob, &list));
}

/// What a refused Accept leaves: not in the group, no key of the list, nobody trusted.
fn nothing_taken(server: &Server, bob: &Phone, list: &str, group: &str) {
    assert!(!in_group(server, group, bob), "joined");
    assert!(!has_key(bob, list), "a key was kept");
    let contacts = records_of(bob, "contact");
    assert!(contacts.is_empty(), "{contacts:?}");
}

/// The server swaps Alice's keys between the row and the yes: refused, and the invitation shows
/// again with the keys it has now.
#[test]
fn a_group_invitation_whose_key_was_swapped_since_shown_is_refused() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (alice, mut bob, list, group) = invited_to_group(&server);
    let row = group_row(&bob);
    let mut carol = sign_up(&server, &alice.clock.clone(), "carol");
    open(&server, &mut carol);
    copy_identity(&server, &carol, &alice);
    let out = bob.groups(&server, yes(&bob, &row));
    assert_eq!(out, GroupsOutcome::Failed(failure("key_changed")));
    nothing_taken(&server, &bob, &list, &group);
    // Neither does a yes to a warning he was never shown.
    let mut warned = row.clone();
    warned.key_changed = true;
    let out = bob.groups(&server, yes(&bob, &warned));
    assert_eq!(out, GroupsOutcome::Failed(failure("key_changed")));
    nothing_taken(&server, &bob, &list, &group);
    // Sealed by other keys than those now: only No is left.
    let now = group_row(&bob);
    assert_ne!(now.fingerprint, row.fingerprint);
    assert!(!now.can_accept);
    let out = bob.groups(&server, yes(&bob, &now));
    assert_eq!(out, GroupsOutcome::Failed(failure("unreadable")));
    nothing_taken(&server, &bob, &list, &group);
}

fn failure(code: &str) -> ensydo_core::features::account::api::Failure {
    ensydo_core::features::account::api::Failure::code(code)
}

/// Bob knows Alice by another key: the invitation warns, and only a yes to the warning with the
/// code shown is taken.
#[test]
fn a_group_invitation_with_a_changed_key_needs_the_code_shown() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = start(&server);
    let key = |column: &str| {
        server.text(&format!(
            "select {column} from user_keys where user_id = '{}'",
            alice.user_id
        ))
    };
    let (public, kem) = (key("public_key"), key("kem_public_key"));
    // Bob remembers other keys of hers: he invited her to a group of his while she had Carol's.
    let mut carol = sign_up(&server, &alice.clock.clone(), "carol");
    open(&server, &mut carol);
    copy_identity(&server, &carol, &alice);
    let club = make_group(&server, &mut bob, "Club", &[]);
    invite_to_group(&server, &mut bob, &club, "alice");
    server.exec(&format!(
        "update user_keys set public_key = '{public}', kem_public_key = '{kem}' where user_id = '{}'",
        alice.user_id
    ));
    let known = records_of(&bob, "contact");

    let group = make_group(&server, &mut alice, "Family", &[&list]);
    invite_to_group(&server, &mut alice, &group, "bob");
    follow(&server, &mut bob, "bob");
    let row = group_row(&bob);
    assert!(row.key_changed && row.can_accept, "{row:?}");
    let refused = |out, bob: &Phone| {
        assert_eq!(out, GroupsOutcome::Failed(failure("key_changed")));
        assert!(!in_group(&server, &group, bob));
        assert!(!has_key(bob, &list));
        assert_eq!(records_of(bob, "contact"), known, "the key he knows stays");
    };
    // He wasn't warned (shown before the key changed), then: another code than the one there is.
    let mut quiet = row.clone();
    quiet.key_changed = false;
    let out = bob.groups(&server, yes(&bob, &quiet));
    refused(out, &bob);
    let mut other = row.clone();
    other.fingerprint = other.fingerprint.chars().rev().collect();
    let out = bob.groups(&server, yes(&bob, &other));
    refused(out, &bob);
    // The warning as shown.
    let out = bob.groups(&server, yes(&bob, &row));
    assert_eq!(out, GroupsOutcome::Done);
    assert!(in_group(&server, &group, &bob));
    assert_eq!(bob.title(&task(1)), Some(json!("Milk")));
    let now = records_of(&bob, "contact");
    assert_eq!(now.len(), 1);
    assert_ne!(now, known, "her new key is the one he knows");
    assert_ne!(now[0]["fields"].get("verified"), Some(&json!(true)));
}

/// The invitation is for another group than the one shown: nothing is joined.
#[test]
fn a_group_invitation_for_another_group_than_shown_is_refused() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list, group) = invited_to_group(&server);
    let row = group_row(&bob);
    let other = make_group(&server, &mut alice, "Others", &[]);
    server.exec(&format!(
        "update group_invites set group_id = '{other}' where id = '{}'",
        row.invite_id
    ));
    let out = bob.groups(&server, yes(&bob, &row));
    assert_eq!(out, GroupsOutcome::Gone);
    nothing_taken(&server, &bob, &list, &group);
    assert!(!in_group(&server, &other, &bob));
    // Shown again, for the other group: the name was sealed for Family, so it doesn't open.
    let now = group_row(&bob);
    assert_eq!((now.group_id.as_str(), now.can_accept), (&*other, false));
    let out = bob.groups(&server, yes(&bob, &now));
    assert_eq!(out, GroupsOutcome::Failed(failure("unreadable")));
    nothing_taken(&server, &bob, &list, &other);
}

/// Withdrawn before the yes, or while it's on its way: it's gone, and he is in nothing.
#[test]
fn a_withdrawn_group_invitation_is_gone() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list, group) = invited_to_group(&server);
    for on_its_way in [false, true] {
        if on_its_way {
            invite_to_group(&server, &mut alice, &group, "bob");
            assert_eq!(bob.sync(&server), None);
        }
        let row = group_row(&bob);
        let gone = format!("delete from group_invites where id = '{}'", row.invite_id);
        if on_its_way {
            bob.before = Some(("/accept".into(), Box::new(move |s| s.exec(&gone))));
        } else {
            server.exec(&gone);
        }
        let out = bob.groups(&server, yes(&bob, &row));
        assert_eq!(out, GroupsOutcome::Gone, "on its way: {on_its_way}");
        assert!(bob.before.is_none());
        assert!(!in_group(&server, &group, &bob));
        assert_eq!(role_on_server(&server, &bob.user_id, &list), "");
        assert!(invitations_screen(&bob).groups.is_empty());
        assert_eq!(bob.sync(&server), None);
        assert_eq!(bob.title(&task(1)), None);
    }
}

/// Both of Bob's phones say yes, the second while the first's is on its way: one joins, the
/// other hears it's gone, and both read the list.
#[test]
fn a_group_invitation_is_accepted_on_two_devices_at_once() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (_alice, mut bob, list, group) = invited_to_group(&server);
    let mut tablet = Phone::new(&bob.clock, "tablet");
    let out = tablet.sign_in(&server, &email("bob"), &PW);
    assert!(matches!(out, AccountOutcome::SignedIn { .. }));
    open(&server, &mut tablet);
    follow(&server, &mut tablet, "bob");
    let (row, same) = (group_row(&bob), group_row(&tablet));
    assert_eq!(row, same);
    // The tablet's whole Accept runs just before the phone's reaches the server.
    let first = std::rc::Rc::new(RefCell::new(tablet));
    let other = first.clone();
    bob.before = Some((
        "/accept".into(),
        Box::new(move |s| {
            let mut tablet = other.borrow_mut();
            let event = yes(&tablet, &same);
            assert_eq!(tablet.groups(s, event), GroupsOutcome::Done);
        }),
    ));
    let out = bob.groups(&server, yes(&bob, &row));
    assert_eq!(out, GroupsOutcome::Gone);
    assert!(in_group(&server, &group, &bob));
    let mut tablet = first.borrow_mut();
    settle(&server, &mut [&mut bob, &mut tablet]);
    for phone in [&bob, &*tablet] {
        assert_eq!(phone.title(&task(1)), Some(json!("Milk")));
        assert!(invitations_screen(phone).groups.is_empty());
        assert_eq!(records_of(phone, "contact").len(), 1);
        // Both devices may have made his other keys at once (then one takes the server's and says
        // so); the shared list's key never differs.
        let keys = keys_of(phone);
        assert!(keys.values().any(|(space, _)| *space == json!(list)));
        for warning in &phone.warnings {
            let of = keys.iter().find(|(id, _)| warning.contains(*id));
            assert!(
                of.is_some_and(|(_, (space, _))| *space != json!(list)),
                "{warning}"
            );
        }
    }
    assert_eq!(keys_of(&bob), keys_of(&tablet));
    assert_eq!(role_on_server(&server, &bob.user_id, &list), "editor");
}

/// Carol shares a list of hers with a group and invites Bob; the server puts that list into
/// Alice's invitation to him, as Carol's. Returns the list.
fn carols_list_in_it(server: &Server, alice: &Phone, bob: &mut Phone) -> String {
    let mut carol = sign_up(server, &alice.clock.clone(), "carol");
    let hers = make_list(server, &mut carol, "carol", &task(7), "Trap");
    open(server, &mut carol);
    assert_eq!(carol.sync(server), None);
    let group = make_group(server, &mut carol, "Trap", &[&hers]);
    invite_to_group(server, &mut carol, &group, "bob");
    let from = carol.user_id.clone();
    bob.lies = Some((
        "/groups".into(),
        Box::new(move |answer| {
            let Some(invites) = answer.get_mut("invites").and_then(Value::as_array_mut) else {
                return;
            };
            let (trap, others): (Vec<_>, Vec<_>) = std::mem::take(invites)
                .into_iter()
                .partition(|i| i["from"]["id"] == json!(from));
            *invites = others;
            for invite in invites {
                let shares = invite["shares"].as_array_mut().unwrap();
                shares.extend(
                    trap.iter()
                        .flat_map(|t| t["shares"].as_array().unwrap().clone()),
                );
            }
        }),
    ));
    hers
}

/// An invitation that carries a list from someone else than who invites: that list isn't taken.
/// (Bob said yes to Alice, and only she is shown.)
#[test]
fn a_group_invitation_brings_only_the_inviters_lists() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (alice, mut bob, list, group) = invited_to_group(&server);
    let hers = carols_list_in_it(&server, &alice, &mut bob);
    assert_eq!(bob.sync(&server), None);
    let row = group_row(&bob);
    assert_eq!(row.lists, 2, "the server says so");
    let out = bob.groups(&server, yes(&bob, &row));
    assert_eq!(out, GroupsOutcome::Done);
    assert!(in_group(&server, &group, &bob));
    assert!(has_key(&bob, &list));
    assert_eq!(bob.title(&task(1)), Some(json!("Milk")));
    assert!(!has_key(&bob, &hers), "Carol's key was taken");
    let contacts = records_of(&bob, "contact");
    assert_eq!(contacts.len(), 1, "only Alice: {contacts:?}");
}

/// The server can't say what waits (`GET /groups` fails): not known, so what's shown stays, and
/// the next ask finds out.
#[test]
fn group_invitations_stay_when_the_server_cannot_say() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (_alice, mut bob, _list, _group) = invited_to_group(&server);
    let row = group_row(&bob);
    // His other phone declines it; this one's ask fails.
    let (status, _) = server.json(
        "DELETE",
        &format!("/api/groups/invites/{}", row.invite_id),
        bob.token.as_deref(),
        Value::Null,
    );
    assert_eq!(status, 204);
    // (The invitations screen's ask and the housekeeping's.)
    for _ in 0..4 {
        bob.faults.push(("/groups".into(), Fault::Unavailable));
    }
    assert_eq!(bob.sync(&server), None);
    assert!(bob.faults.len() < 4, "never asked");
    bob.faults.clear();
    assert_eq!(group_row(&bob), row);
    assert_eq!(bob.sync(&server), None);
    assert!(invitations_screen(&bob).groups.is_empty());
}

/// The app is closed anywhere in an Accept: afterwards the invitation is still there to accept,
/// or he is in and reads the list.
#[test]
fn an_accepted_group_invitation_cut_off_anywhere_can_be_done_again() {
    for first in (0..).step_by(4) {
        let cut: Option<Vec<bool>> = std::thread::scope(|threads| {
            let rounds: Vec<_> = (first..first + 4)
                .map(|step| threads.spawn(move || group_accept_cut_after(step)))
                .collect();
            let ends = rounds.into_iter().map(|round| round.join().unwrap());
            ends.collect()
        });
        let Some(cut) = cut else {
            return;
        };
        if let Some(whole) = cut.iter().position(|cut| !cut) {
            assert!(first + whole > 2, "never cut off halfway");
            break;
        }
    }
}

/// One round of it: whether the Accept was cut off. None: no test database.
fn group_accept_cut_after(step: usize) -> Option<bool> {
    let server = Server::start_discoverable()?;
    let (_alice, mut bob, list, group) = invited_to_group(&server);
    let row = group_row(&bob);
    let event = ensydo_core::Event::Groups(yes(&bob, &row));
    let cut = cut_event_after(&server, &mut bob, "bob", step, event);
    follow(&server, &mut bob, "bob");
    if !in_group(&server, &group, &bob) {
        assert!(cut, "it ended without joining");
        let row = group_row(&bob);
        assert!(!row.key_changed && row.can_accept, "after {step}: {row:?}");
        let out = bob.groups(&server, yes(&bob, &row));
        assert_eq!(out, GroupsOutcome::Done, "closed after {step}");
    }
    assert_eq!(bob.sync(&server), None);
    assert_eq!(bob.sync(&server), None);
    assert!(in_group(&server, &group, &bob));
    assert_eq!(role_on_server(&server, &bob.user_id, &list), "editor");
    let title = bob.title(&task(1));
    assert_eq!(title, Some(json!("Milk")), "closed after {step}");
    assert!(invitations_screen(&bob).groups.is_empty());
    assert!(bob.warnings.is_empty(), "{step}: {:?}", bob.warnings);
    Some(cut)
}

/// On a server without user discovery Alice asks Bob's address to join her group; he says yes to
/// the request shown. Not invited yet: (Alice, Bob, list, group).
fn asked_to_join(server: &Server) -> (Phone, Phone, String, String) {
    let (mut alice, mut bob, list) = start(server);
    let group = make_group(server, &mut alice, "Family", &[&list]);
    let now = alice.now();
    let event = GroupsEvent::InviteByEmail {
        now,
        group: group.clone(),
        email: email("bob"),
        locale: Some("en".into()),
    };
    let out = alice.groups(server, event);
    assert!(
        matches!(out, GroupsOutcome::InvitedByEmail { .. }),
        "{out:?}"
    );
    follow(server, &mut bob, "bob");
    let asked = group_request(&bob);
    assert_eq!((asked.space_id.as_str(), asked.accepted), (&*group, false));
    assert!(!asked.fingerprint.is_empty() && !asked.key_changed);
    let event = GroupsEvent::AcceptRequest {
        now: bob.now(),
        request: asked.request_id.clone(),
        group: asked.space_id.clone(),
        from: asked.from_id.clone(),
        email: asked.email.clone(),
        expected_fingerprint: asked.fingerprint.clone(),
        key_changed: asked.key_changed,
    };
    assert_eq!(bob.groups(server, event), GroupsOutcome::Done);
    assert!(group_request(&bob).accepted, "joining");
    assert!(!in_group(server, &group, &bob));
    (alice, bob, list, group)
}

/// Alice's housekeeping sends the invitation Bob said yes to.
fn sends_it(server: &Server, alice: &mut Phone) {
    let now = alice.now();
    let out = alice.sharing(server, &SharingEvent::Refresh { now });
    assert!(
        matches!(out, Outcome::Refreshed { invited: 1, .. }),
        "{out:?}"
    );
}

/// A request to join a group, accepted: once Alice's invitation comes Bob joins without being
/// asked again, his first group. The server failing at that shows it as any invitation, and the
/// next sync joins.
// @feature:share.groups
#[test]
fn a_group_said_yes_to_is_joined_once_its_invitation_comes() {
    for fails in [false, true] {
        let Some(server) = Server::start_with_mail() else {
            return;
        };
        let (mut alice, mut bob, list, group) = asked_to_join(&server);
        sends_it(&server, &mut alice);
        if fails {
            // Both tries of one sync: the invitations screen's and the housekeeping's.
            for _ in 0..2 {
                bob.faults.push(("/accept".into(), Fault::Unavailable));
            }
            assert_eq!(bob.sync(&server), None);
            assert!(!in_group(&server, &group, &bob));
            let row = group_row(&bob);
            assert!(row.can_accept && !row.key_changed, "{row:?}");
            bob.faults.clear();
        }
        assert_eq!(bob.sync(&server), None);
        assert!(in_group(&server, &group, &bob), "fails: {fails}");
        assert_eq!(bob.sync(&server), None);
        assert_eq!(bob.title(&task(1)), Some(json!("Milk")), "fails: {fails}");
        assert_eq!(role_on_server(&server, &bob.user_id, &list), "editor");
        let shown = invitations_screen(&bob);
        assert!(shown.groups.is_empty() && shown.group_requests.is_empty());
        assert!(bob.warnings.is_empty(), "{:?}", bob.warnings);
    }
}

/// The same without the invitations on screen: the housekeeping joins, though he is in no
/// group yet.
#[test]
fn the_housekeeping_joins_a_first_group_said_yes_to() {
    let Some(server) = Server::start_with_mail() else {
        return;
    };
    let (mut alice, mut bob, _list, group) = asked_to_join(&server);
    sends_it(&server, &mut alice);
    // The app starts again, with no screen.
    let account = Account::of(&email("bob"), &PW, &bob.user_id);
    let (_, master) = server.log_in(&account);
    bob.reopen(master);
    assert_eq!(bob.open(&server), None);
    let now = bob.now();
    let out = bob.sharing(&server, &SharingEvent::Refresh { now });
    assert!(matches!(out, Outcome::Refreshed { .. }), "{out:?}");
    assert!(in_group(&server, &group, &bob));
    assert_eq!(bob.sync(&server), None);
    assert_eq!(bob.title(&task(1)), Some(json!("Milk")));
}

/// Nothing is joined without asking when the invitation carries someone else's list, or comes
/// from other keys than the ones he said yes to: it shows as an invitation.
#[test]
fn a_group_said_yes_to_is_not_joined_when_the_invitation_is_another() {
    for swapped in [false, true] {
        let Some(server) = Server::start_with_mail() else {
            return;
        };
        let (mut alice, mut bob, list, group) = asked_to_join(&server);
        sends_it(&server, &mut alice);
        let mut carol = sign_up(&server, &alice.clock.clone(), "carol");
        open(&server, &mut carol);
        if swapped {
            copy_identity(&server, &carol, &alice);
        } else {
            let key = |column: &str| {
                let id = &carol.user_id;
                server.text(&format!(
                    "select {column} from user_keys where user_id = '{id}'"
                ))
            };
            let from = json!({
                "id": carol.user_id, "email": email("carol"),
                "publicKey": key("public_key"), "kemPublicKey": key("kem_public_key"),
            });
            bob.lies = Some((
                "/groups".into(),
                Box::new(move |answer| {
                    for invite in answer["invites"].as_array_mut().unwrap() {
                        for share in invite["shares"].as_array_mut().unwrap() {
                            share["from"] = from.clone();
                        }
                    }
                }),
            ));
        }
        assert_eq!(bob.sync(&server), None);
        assert!(!in_group(&server, &group, &bob), "swapped: {swapped}");
        assert!(!has_key(&bob, &list));
        let row = group_row(&bob);
        assert_eq!((row.key_changed, row.can_accept), (swapped, !swapped));
    }
}

/// Declining a request to join a group: it's gone, and gone again.
#[test]
fn a_request_to_join_a_group_is_declined() {
    let Some(server) = Server::start_with_mail() else {
        return;
    };
    let (mut alice, mut bob, list) = start(&server);
    let group = make_group(&server, &mut alice, "Family", &[&list]);
    let now = alice.now();
    let event = GroupsEvent::InviteByEmail {
        now,
        group: group.clone(),
        email: email("bob"),
        locale: None,
    };
    alice.groups(&server, event);
    follow(&server, &mut bob, "bob");
    let request = group_request(&bob).request_id;
    for _ in 0..2 {
        let now = bob.now();
        let request = request.clone();
        let out = bob.groups(&server, GroupsEvent::DeclineRequest { now, request });
        assert_eq!(out, GroupsOutcome::Done);
        assert!(invitations_screen(&bob).group_requests.is_empty());
    }
    assert!(records_of(&bob, "contact").is_empty());
}

/// Another device of `phone`'s user, signed in now, with the app on screen. Not synced yet.
fn another_device(server: &Server, clock: &Clock, phone: &Phone, name: &str) -> Phone {
    let (token, master) = server.log_in(&Account::of(&email(name), &PW, &phone.user_id));
    let mut other = Phone::with_master_key(clock, name, Some(master));
    other.token = Some(token);
    other.user_id.clone_from(&phone.user_id);
    assert_eq!(other.open(server), None);
    follow(server, &mut other, name);
    other
}

/// What `phone` noted of when `user` was invited to `list` and gone from it, and whether that's
/// still to be pushed.
fn invite_times(phone: &Phone, list: &str, user: &str) -> Option<(Value, bool)> {
    let mut all = phone.store.all().unwrap().into_iter().filter_map(|r| {
        let p = json!(r.payload?);
        let f = &p["fields"];
        let same = p["type"] == "inviteTimes" && f["list"] == list && f["user"] == user;
        same.then(|| (p.clone(), r.dirty))
    });
    let one = all.next();
    assert!(all.next().is_none(), "one record per person and list");
    one
}

/// Alice on two devices, with a list on its second key that Bob was invited to: both of her
/// devices looked who holds that key before he said so. `off`: how far the clock of her second
/// device is off.
fn looked_before_he_said_so(server: &Server, off: i64) -> (Clock, Phone, Phone, Phone, String) {
    let (mut alice, mut bob, list) = start(server);
    let clock = alice.clock.clone();
    follow(server, &mut alice, "alice");
    let mut second = another_device(server, &clock.off_by(off), &alice, "alice");
    // Carol joins and goes: the list's second key.
    let carol = joined(server, &mut alice, &list, "carol");
    settle(server, &mut [&mut alice, &mut second]);
    let event = SharingEvent::Remove {
        now: alice.now(),
        list: list.clone(),
        user: carol.user_id.clone(),
    };
    assert_eq!(alice.sharing(server, &event), removed());
    settle(server, &mut [&mut alice, &mut second]);
    assert_eq!(key_version(&second, &list), 2);

    let out = invite(server, &mut alice, &list, "bob", Some(Role::Editor));
    assert!(matches!(out, Outcome::Invited { .. }), "{out:?}");
    let inv = invitation(server, &mut bob);
    // He accepts, and is cut off before he can say which key he holds.
    let accept = ensydo_core::Event::Sharing(SharingEvent::Accept {
        now: bob.now(),
        share_id: inv.share_id,
        verified: false,
        expected_fingerprint: None,
        space_id: None,
    });
    drive(server, &mut bob, accept, |phone, _, _| {
        if role_on_server(server, &phone.user_id, &list) == "editor" {
            phone.offline = true;
        }
    });
    assert_eq!(role_on_server(server, &bob.user_id, &list), "editor");
    settle(server, &mut [&mut alice, &mut second]);
    for phone in [&alice, &second] {
        assert!(said(phone, &list, &bob.user_id).unwrap_or(0) < 2);
        let (times, _) = invite_times(phone, &list, &bob.user_id).unwrap();
        assert_eq!(times["fields"]["goneAt"], Value::Null, "{times}");
    }
    bob.offline = false;
    follow(server, &mut bob, "bob");
    settle(server, &mut [&mut bob, &mut alice, &mut second]);
    for phone in [&alice, &second] {
        assert_eq!(said(phone, &list, &bob.user_id), Some(2));
    }
    (clock, alice, second, bob, list)
}

/// Every record but the device's own log, and whether it's still to be pushed.
fn held(phone: &Phone) -> BTreeMap<String, (Value, bool)> {
    let all = phone.store.all().unwrap().into_iter();
    all.filter_map(|r| Some((r.id, (json!(r.payload?), r.dirty))))
        .filter(|(_, (p, _))| p["type"] != "log")
        .collect()
}

#[test]
fn a_new_devices_note_reaches_the_others() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (clock, mut alice, mut second, mut bob, list) = looked_before_he_said_so(&server, 0);
    clock.advance(3_600_000);
    let signed_in = clock.tick();
    let mut fresh = another_device(&server, &clock, &alice, "alice");
    let mut sent = Vec::new();
    for _ in 0..3 {
        let now = fresh.now();
        let sync = ensydo_core::Event::Sync(ensydo_core::features::sync::Event::Sync { now });
        drive(&server, &mut fresh, sync, |_, method, path| {
            if method == "post" && path.contains("/shares") {
                sent.push(path.to_owned());
            }
        });
    }
    let (times, dirty) = invite_times(&fresh, &list, &bob.user_id).unwrap();
    assert!(!dirty, "pushed");
    assert_eq!(times["fields"]["goneAt"], times["fields"]["invitedAt"]);
    let at = times["ts"]["goneAt"].as_str().unwrap();
    assert!(i64::from_str_radix(at.get(..9).unwrap(), 36).unwrap() >= signed_in);
    for phone in [&alice, &second] {
        let (old, _) = invite_times(phone, &list, &bob.user_id).unwrap();
        assert_eq!(old["fields"]["goneAt"], Value::Null, "{old}");
    }
    assert!(sent.is_empty(), "a key sent again: {sent:?}");
    // Once each, and all three have the same.
    for phone in [&mut alice, &mut second] {
        assert_eq!(phone.sync(&server), None);
        let now = invite_times(phone, &list, &bob.user_id).unwrap();
        assert_eq!(now, (times.clone(), false));
    }
    settle(
        &server,
        &mut [&mut alice, &mut second, &mut fresh, &mut bob],
    );
    let all = held(&fresh);
    assert_eq!(held(&alice), all);
    assert_eq!(held(&second), all);
    assert!(all.values().all(|(_, dirty)| !dirty));
    assert_eq!(role_on_server(&server, &bob.user_id, &list), "editor");
    assert_eq!(keys_waiting(&server, &bob, &list), 0);
    assert_eq!(key_version(&bob, &list), 2);
    settle(
        &server,
        &mut [&mut alice, &mut second, &mut fresh, &mut bob],
    );
    assert_eq!(held(&alice), all, "a further round changes nothing");
    assert_eq!(held(&second), all);
    assert_eq!(held(&fresh), all);
}

#[test]
fn taken_out_before_a_new_devices_note_arrives_stays_out() {
    // The device that takes him out: its clock right, an hour behind, an hour ahead. The new
    // device's note is pushed before he's taken out, or after.
    std::thread::scope(|threads| {
        for off in [0, -3_600_000, 3_600_000] {
            for late in [false, true] {
                threads.spawn(move || taken_out_around_the_note(off, late));
            }
        }
    });
}

fn taken_out_around_the_note(off: i64, late: bool) {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (clock, mut alice, mut second, mut bob, list) = looked_before_he_said_so(&server, off);
    clock.advance(60_000);
    let mut fresh = another_device(&server, &clock, &alice, "alice");
    let now = fresh.now();
    let sync = ensydo_core::Event::Sync(ensydo_core::features::sync::Event::Sync { now });
    let bob_id = bob.user_id.clone();
    drive(&server, &mut fresh, sync, |phone, _, _| {
        let noted = invite_times(phone, &list, &bob_id);
        if late && noted.is_some_and(|(t, _)| t["fields"]["goneAt"] != Value::Null) {
            phone.offline = true;
        }
    });
    if !late {
        assert_eq!(fresh.sync(&server), None);
    }
    let (times, dirty) = invite_times(&fresh, &list, &bob_id).unwrap();
    assert_eq!(times["fields"]["goneAt"], times["fields"]["invitedAt"]);
    assert_eq!(dirty, late);
    let (old, _) = invite_times(&second, &list, &bob_id).unwrap();
    assert_eq!(old["fields"]["goneAt"], Value::Null, "{old}");

    let event = SharingEvent::Remove {
        now: second.now(),
        list: list.clone(),
        user: bob_id.clone(),
    };
    assert_eq!(second.sharing(&server, &event), removed());
    fresh.offline = false;
    let _ = bob.sync(&server);
    settle(&server, &mut [&mut fresh, &mut alice, &mut second]);
    settle(&server, &mut [&mut fresh, &mut alice, &mut second]);
    let _ = bob.sync(&server);
    assert_eq!(role_on_server(&server, &bob_id, &list), "");
    assert_eq!(keys_waiting(&server, &bob, &list), 0);
    for phone in [&alice, &second, &fresh] {
        assert_eq!(key_version(phone, &list), 3, "{off} {late}");
        let all = held(phone);
        let his: Vec<_> = all
            .values()
            .filter(|(p, _)| p["type"] == "member" && p["fields"]["user"] == json!(bob_id))
            .collect();
        assert!(!his.is_empty());
        for (p, _) in his {
            assert_eq!(p["fields"]["removed"], true, "{off} {late}: {p}");
        }
        assert_eq!(held(phone), held(&fresh), "{off} {late}");
    }
    let title = json!({ "title": "Bread", "order": "a1" });
    put(&server, &mut alice, &list, &task(9), title);
    let _ = bob.sync(&server);
    assert_eq!(bob.title(&task(9)), None, "{off} {late}");
}
