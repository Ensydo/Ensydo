//! Lists that wait for one new key ([`ensydo_types::protocol::SpaceInfo::old_key`]; FzAguOUx): the
//! owner's app makes it once, with everything in the list as it was for everyone.

use std::rc::Rc;

use super::*;

/// Marks `list` as migration 070 does: made before apps wrote into a list who is in it (1), or
/// since (2).
fn mark(server: &Server, list: &str, old_key: u8) {
    // The tests' own sign-ins for a key (`log_in`) are no devices: they never sync.
    server.exec(&format!(
        "delete from sessions s where sync_protocol is null and exists (
           select 1 from sessions o where o.user_id = s.user_id and o.sync_protocol is not null); \
         update spaces set old_key = {old_key} where id = '{list}'"
    ));
}

/// The mark as the server has it; 0: none.
fn marked(server: &Server, list: &str) -> i64 {
    server.count(&format!(
        "select coalesce(old_key, 0)::bigint from spaces where id = '{list}'"
    ))
}

/// How many of the list's records the server has under an older key than `version`.
fn under_older(server: &Server, list: &str, version: u64) -> i64 {
    server.count(&format!(
        "select count(*) from records where space_id = '{list}' and ciphertext is not null \
         and key_id <> '{list}:{version}'"
    ))
}

/// The app is open for a while: it looks for lists that wait at most every ten minutes.
fn open_a_while(server: &Server, phone: &mut Phone) {
    phone.clock.advance(11 * 60_000);
    for _ in 0..2 {
        assert_eq!(phone.sync(server), None);
        // What the web's and the Android app's `#sync` does first: takes what was sent; then the
        // housekeeping.
        let now = phone.now();
        phone.sharing(server, &SharingEvent::ReceiveShares { now, ask: None });
        let now = phone.now();
        phone.sharing(server, &SharingEvent::Refresh { now });
        assert_eq!(phone.sync(server), None);
    }
}

fn a_while(server: &Server, phones: &mut [&mut Phone]) {
    for _ in 0..6 {
        for phone in phones.iter_mut() {
            open_a_while(server, phone);
        }
    }
}

/// What everyone in the list has: the tasks' titles.
fn titles(phone: &Phone, list: &str) -> Vec<String> {
    let mut all: Vec<String> = phone
        .store
        .all()
        .unwrap()
        .into_iter()
        .filter(|r| r.space_id == list)
        .filter_map(|r| r.payload)
        .filter(|p| p["type"] == "item")
        .filter_map(|p| p["fields"]["title"].as_str().map(str::to_owned))
        .collect();
    all.sort();
    all
}

/// The list has its new key and nothing is left under the one before, for everyone.
fn done(server: &Server, phones: &[&Phone], list: &str, version: u64, want: &[&str]) {
    assert_eq!(marked(server, list), 0, "the mark is still there");
    assert_eq!(under_older(server, list, version), 0, "under an older key");
    for phone in phones {
        assert_eq!(key_version(phone, list), version, "{}", phone.user_id);
        assert_eq!(titles(phone, list), want, "{}", phone.user_id);
        // Two devices of one person made a key for the same version (their profile's when both
        // signed in, too): the first on the server is the one.
        let expected = |w: &&String| w.ends_with("differs from the server's, taking the server's");
        let others = phone.warnings.iter().filter(|w| !expected(w));
        assert_eq!(others.collect::<Vec<_>>(), Vec::<&String>::new());
    }
}

#[test]
fn a_waiting_list_gets_one_new_key() {
    for old_key in [1, 2] {
        let Some(server) = Server::start_discoverable() else {
            return;
        };
        let (mut alice, mut bob, list) = shared(&server);
        write_title(&server, &mut alice, &list, "Bread");
        mark(&server, &list, old_key);
        a_while(&server, &mut [&mut alice, &mut bob]);
        done(&server, &[&alice, &bob], &list, 2, &["Bread", "Milk"]);
        assert_eq!(said(&alice, &list, &bob.user_id), Some(2));
        // Never again, whatever the server says: this one was made by the user's own app.
        mark(&server, &list, old_key);
        a_while(&server, &mut [&mut alice, &mut bob]);
        done(&server, &[&alice, &bob], &list, 2, &["Bread", "Milk"]);
    }
}

/// What keeps a list waiting, and what ends that.
struct Reason {
    what: &'static str,
    begin: fn(&Server, &mut Phone, &Phone, &str),
    end: fn(&Server, &mut Phone, &Phone, &str),
}

const REASONS: [Reason; 7] = [
    Reason {
        what: "a device of his with an older app",
        begin: |server, _, bob, _| {
            server.exec(&format!(
                "update sessions set sync_protocol = 6 where user_id = '{}'",
                bob.user_id
            ));
        },
        end: |_, _, _, _| {},
    },
    Reason {
        what: "a device of his that never pulled",
        begin: |server, _, bob, _| {
            server.exec(&format!(
                "update sessions set sync_protocol = null where user_id = '{}'",
                bob.user_id
            ));
        },
        end: |_, _, _, _| {},
    },
    Reason {
        what: "no device of his for a month",
        begin: |server, _, bob, _| {
            server.exec(&format!(
                "update sessions set last_seen_at = now() - interval '31 days' where user_id = '{}'",
                bob.user_id
            ));
        },
        end: |server, _, bob, _| {
            server.exec(&format!(
                "update sessions set last_seen_at = now() where user_id = '{}'",
                bob.user_id
            ));
        },
    },
    Reason {
        what: "another device of her own with an older app",
        begin: |server, alice, _, _| {
            server.log_in(&Account::of(&email("alice"), &PW, &alice.user_id));
            server.exec(&format!(
                "update sessions set sync_protocol = 6 where sync_protocol is null and user_id = '{}'",
                alice.user_id
            ));
        },
        end: |server, alice, _, _| {
            // It was signed out.
            server.exec(&format!(
                "delete from sessions where sync_protocol = 6 and user_id = '{}'",
                alice.user_id
            ));
        },
    },
    Reason {
        what: "an invitation to an address",
        begin: |server, alice, _, list| {
            // (A test server can't send mail. The address doesn't matter: hers.)
            server.exec(&format!(
                "insert into pending_shares (space_id, from_user, email_enc, email_hmac, via, \
                 expires_at) select '{list}', id, email_enc, email_hmac, 'email', \
                 now() + interval '7 days' from users where id = '{}'",
                alice.user_id
            ));
            assert_eq!(members(server, alice, list).2, 1);
        },
        end: withdraw_all,
    },
    Reason {
        what: "no key of his to seal it for",
        begin: |server, _, bob, _| {
            server.exec(&format!(
                "create table if not exists kem_was as select user_id, kem_public_key k from user_keys; \
                 update user_keys set kem_public_key = null where user_id = '{}'",
                bob.user_id
            ));
        },
        end: |server, _, _, _| {
            server.exec(
                "update user_keys u set kem_public_key = k from kem_was w where w.user_id = u.user_id",
            );
        },
    },
    Reason {
        what: "he isn't in the list for the server",
        begin: |server, _, bob, list| {
            server.exec(&format!(
                "create table member_was as select * from space_members where user_id = '{0}' \
                 and space_id = '{list}'; \
                 delete from space_members where user_id = '{0}' and space_id = '{list}'",
                bob.user_id
            ));
        },
        end: |server, _, _, _| server.exec("insert into space_members select * from member_was"),
    },
];

/// Takes every invitation of the list back.
fn withdraw_all(server: &Server, alice: &mut Phone, _: &Phone, list: &str) {
    server.exec(&format!(
        "delete from pending_shares where space_id = '{list}'"
    ));
    assert_eq!(alice.sync(server), None);
}

/// While something speaks against it, nothing happens to the list; then it gets its key.
#[test]
fn a_list_waits_while_not_everyone_could_follow() {
    for reason in REASONS {
        let Some(server) = Server::start_discoverable() else {
            return;
        };
        let what = reason.what;
        let (mut alice, mut bob, list) = shared(&server);
        write_title(&server, &mut alice, &list, "Bread");
        settle(&server, &mut [&mut alice, &mut bob]);
        (reason.begin)(&server, &mut alice, &bob, &list);
        mark(&server, &list, 1);
        a_while(&server, &mut [&mut alice]);
        assert_eq!(key_version(&alice, &list), 1, "{what}");
        assert_eq!(marked(&server, &list), 1, "{what}");
        assert_eq!(titles(&alice, &list), ["Bread", "Milk"], "{what}");
        (reason.end)(&server, &mut alice, &bob, &list);
        a_while(&server, &mut [&mut bob, &mut alice]);
        assert_eq!(key_version(&alice, &list), 2, "{what}");
        done(&server, &[&alice, &bob], &list, 2, &["Bread", "Milk"]);
    }
}

/// Bob starts to use an older app while Alice's is at it: as long as it hasn't sent the key, it
/// makes none, and the list waits.
#[test]
fn an_older_app_that_comes_in_meanwhile() {
    let mut in_time = 0;
    for skip in 0.. {
        let Some(server) = Server::start_discoverable() else {
            return;
        };
        let (mut alice, mut bob, list) = shared(&server);
        // Everything else her app writes for itself is there.
        a_while(&server, &mut [&mut alice, &mut bob]);
        mark(&server, &list, 1);
        alice.clock.advance(11 * 60_000);
        let hers = format!(
            "select count(*) from records r join spaces s on s.id = r.space_id \
             join space_members m on m.space_id = s.id \
             where s.kind = 'personal' and m.user_id = '{}'",
            alice.user_id
        );
        let had = server.count(&hers);
        let nothing_sent = Rc::new(RefCell::new(false));
        let (note, his) = (Rc::clone(&nothing_sent), bob.user_id.clone());
        alice.before_skip = skip;
        alice.before = Some((
            "/members".into(),
            Box::new(move |server| {
                *note.borrow_mut() = server.count(&hers) == had;
                server.exec(&format!(
                    "update sessions set sync_protocol = 6 where user_id = '{his}'"
                ));
            }),
        ));
        assert_eq!(alice.sync(&server), None);
        let now = alice.now();
        alice.sharing(&server, &SharingEvent::Refresh { now });
        if alice.before.take().is_some() {
            break;
        }
        alice.before_skip = 0;
        if *nothing_sent.borrow() {
            in_time += 1;
            a_while(&server, &mut [&mut alice]);
            assert_eq!(key_version(&alice, &list), 1, "at {skip}");
        }
        // His app of today again.
        a_while(&server, &mut [&mut bob, &mut alice]);
        done(&server, &[&alice, &bob], &list, 2, &["Milk"]);
    }
    assert!(in_time > 0);
}

/// Bob still lacks the key the list got before, from an app that didn't note that it made it: no
/// other one until he has it.
#[test]
fn a_member_who_lacks_the_key_before() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = shared(&server);
    let carol = joined(&server, &mut alice, &list, "carol");
    settle(&server, &mut [&mut alice, &mut bob]);
    let event = SharingEvent::Remove {
        now: alice.now(),
        list: list.clone(),
        user: carol.user_id.clone(),
    };
    assert_eq!(alice.sharing(&server, &event), removed());
    assert_eq!(key_version(&alice, &list), 2);
    let made: Vec<String> = alice
        .store
        .all()
        .unwrap()
        .into_iter()
        .filter(|r| r.payload.as_ref().is_some_and(|p| p.get("made").is_some()))
        .map(|r| r.id)
        .collect();
    assert_eq!(made.len(), 1);
    alice
        .store
        .modify(&made, &mut |r, _| {
            let mut r = r.unwrap();
            r.payload.as_mut().unwrap().shift_remove("made");
            Ok(Some(r))
        })
        .unwrap();
    mark(&server, &list, 1);
    a_while(&server, &mut [&mut alice]);
    assert_eq!(key_version(&alice, &list), 2);
    a_while(&server, &mut [&mut bob, &mut alice]);
    done(&server, &[&alice, &bob], &list, 3, &["Milk"]);
}

/// The mark goes only once nothing is left under the key before.
#[test]
fn the_mark_goes_last() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = shared(&server);
    settle(&server, &mut [&mut alice, &mut bob]);
    mark(&server, &list, 1);
    let id = list.clone();
    alice.before = Some((
        "/old-key".into(),
        Box::new(move |server| assert_eq!(under_older(server, &id, 2), 0)),
    ));
    a_while(&server, &mut [&mut alice, &mut bob]);
    assert!(alice.before.is_none());
    done(&server, &[&alice, &bob], &list, 2, &["Milk"]);
}

/// Someone whose app is older keeps reading and writing: their list keeps its key.
#[test]
fn a_member_with_an_older_app_goes_on_as_before() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = shared(&server);
    mark(&server, &list, 1);
    let older = format!(
        "update sessions set sync_protocol = 6 where user_id = '{}'",
        bob.user_id
    );
    for n in 0..4 {
        // (His app says 7 with every pull; the older one says 6.)
        write_title(&server, &mut bob, &list, &format!("Bread {n}"));
        open_a_while(&server, &mut bob);
        server.exec(&older);
        open_a_while(&server, &mut alice);
        assert_eq!(key_version(&alice, &list), 1);
        assert_eq!(alice.title(&task(2)), Some(json!(format!("Bread {n}"))));
        put(
            &server,
            &mut alice,
            &list,
            &task(1),
            json!({ "title": format!("Milk {n}") }),
        );
        assert_eq!(bob.sync(&server), None);
        server.exec(&older);
        assert_eq!(bob.title(&task(1)), Some(json!(format!("Milk {n}"))));
    }
    assert_eq!(marked(&server, &list), 1);
}

/// A list with nobody else in it: one that surely was never shared only loses its mark.
#[test]
fn a_list_of_ones_own() {
    for (old_key, version) in [(2, 1), (1, 2)] {
        let Some(server) = Server::start_discoverable() else {
            return;
        };
        let (mut alice, _bob, list) = start(&server);
        follow(&server, &mut alice, "alice");
        mark(&server, &list, old_key);
        a_while(&server, &mut [&mut alice]);
        done(&server, &[&alice], &list, version, &["Milk"]);
    }
}

/// Removing someone gives the list a new key anyway: that's the one it waits for.
#[test]
fn a_key_made_when_someone_was_taken_out_is_enough() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = shared(&server);
    let carol = joined(&server, &mut alice, &list, "carol");
    settle(&server, &mut [&mut alice, &mut bob]);
    mark(&server, &list, 1);
    let event = SharingEvent::Remove {
        now: alice.now(),
        list: list.clone(),
        user: carol.user_id.clone(),
    };
    assert_eq!(alice.sharing(&server, &event), removed());
    a_while(&server, &mut [&mut alice, &mut bob]);
    done(&server, &[&alice, &bob], &list, 2, &["Milk"]);
}

/// Another list that Alice shares with Bob, with the task "Tent".
fn with_bob_too(server: &Server, alice: &mut Phone, bob: &mut Phone) -> String {
    let list = make_list(server, alice, "alice", &task(5), "Tent");
    closed(server, alice, "alice");
    follow(server, alice, "alice");
    assert_eq!(alice.sync(server), None);
    let out = invite(server, alice, &list, "bob", Some(Role::Editor));
    assert!(matches!(out, Outcome::Invited { .. }), "{out:?}");
    let inv = invitation(server, bob);
    let event = SharingEvent::Accept {
        now: bob.now(),
        share_id: inv.share_id,
        verified: false,
        expected_fingerprint: None,
        space_id: None,
    };
    bob.run(server, ensydo_core::Event::Sharing(event));
    settle(server, &mut [alice, bob]);
    list
}

/// One list at a time for each person: the second waits until Bob holds the first one's key, and
/// one without him doesn't.
#[test]
fn one_list_at_a_time_for_each_person() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, first) = shared(&server);
    closed(&server, &mut alice, "alice");
    let second = with_bob_too(&server, &mut alice, &mut bob);
    let third = make_list(&server, &mut alice, "alice", &task(6), "Rope");
    closed(&server, &mut alice, "alice");
    follow(&server, &mut alice, "alice");
    assert_eq!(alice.sync(&server), None);
    let mut carol = joined(&server, &mut alice, &third, "carol");
    settle(&server, &mut [&mut alice, &mut bob, &mut carol]);
    let lists = [&first, &second, &third];
    for list in lists {
        mark(&server, list, 1);
    }
    a_while(&server, &mut [&mut alice, &mut carol]);
    let held = |phone: &Phone| lists.map(|list| key_version(phone, list));
    let versions = held(&alice);
    assert_eq!(versions[2], 2);
    assert_eq!(versions[0] + versions[1], 3, "{versions:?}");
    a_while(&server, &mut [&mut alice, &mut bob, &mut carol]);
    done(&server, &[&alice, &bob], &first, 2, &["Milk"]);
    done(&server, &[&alice, &bob], &second, 2, &["Tent"]);
    done(&server, &[&alice, &carol], &third, 2, &["Rope"]);
}

/// How many requests whose path contains `path` the app sends while it's open.
fn requests(server: &Server, phone: &mut Phone, path: &str) -> usize {
    const MANY: usize = 1_000_000;
    phone.before = Some((path.into(), Box::new(|_| ())));
    phone.before_skip = MANY;
    open_a_while(server, phone);
    phone.before = None;
    MANY - std::mem::take(&mut phone.before_skip)
}

/// Lists that wait for someone's older app cost no pulls and no looks for keys sent: they may wait
/// for weeks.
#[test]
fn lists_that_cannot_have_their_key_yet_ask_nothing() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, first) = shared(&server);
    closed(&server, &mut alice, "alice");
    let second = with_bob_too(&server, &mut alice, &mut bob);
    a_while(&server, &mut [&mut bob, &mut alice]);
    let looks = ["/sync/pull", "/shares"];
    let before = looks.map(|path| requests(&server, &mut alice, path));
    assert!(before.iter().all(|n| *n > 0));
    let lists = [&first, &second];
    for list in lists {
        mark(&server, list, 1);
    }
    server.exec(&format!(
        "update sessions set sync_protocol = 6 where user_id = '{}'",
        bob.user_id
    ));
    for _ in 0..3 {
        let now = looks.map(|path| requests(&server, &mut alice, path));
        assert_eq!(now, before);
    }
    assert_eq!(lists.map(|list| key_version(&alice, list)), [1, 1]);
    a_while(&server, &mut [&mut bob, &mut alice]);
    done(&server, &[&alice, &bob], &first, 2, &["Milk"]);
    done(&server, &[&alice, &bob], &second, 2, &["Tent"]);
}

/// A viewer can't say which key they hold: the list counts as done a day after its new key.
#[test]
fn a_viewer_reads_on_and_the_list_is_done_a_day_later() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = start(&server);
    let out = invite(&server, &mut alice, &list, "bob", Some(Role::Viewer));
    assert!(matches!(out, Outcome::Invited { .. }), "{out:?}");
    let inv = invitation(&server, &mut bob);
    accept(&server, &mut bob, &inv.share_id);
    follow(&server, &mut alice, "alice");
    follow(&server, &mut bob, "bob");
    settle(&server, &mut [&mut alice, &mut bob]);
    mark(&server, &list, 1);
    a_while(&server, &mut [&mut alice, &mut bob]);
    assert_eq!(key_version(&bob, &list), 2);
    assert_eq!(titles(&bob, &list), ["Milk"]);
    assert_eq!(marked(&server, &list), 1);
    alice.clock.advance(24 * 60 * 60_000);
    a_while(&server, &mut [&mut alice, &mut bob]);
    done(&server, &[&alice, &bob], &list, 2, &["Milk"]);
}

/// Runs `round` with 0, 1, 2… until it says that there's no such step, four at a time: each has its
/// own server and takes seconds.
fn at_every_step(least: usize, round: fn(usize) -> Option<bool>) {
    for first in (0..).step_by(4) {
        let there: Option<Vec<bool>> = std::thread::scope(|threads| {
            let rounds: Vec<_> = (first..first + 4)
                .map(|step| threads.spawn(move || round(step)))
                .collect();
            rounds.into_iter().map(|r| r.join().unwrap()).collect()
        });
        let Some(there) = there else {
            return;
        };
        if let Some(end) = there.iter().position(|there| !there) {
            assert!(first + end >= least, "only {} steps", first + end);
            break;
        }
    }
}

/// The owner's app is closed after each step, from the look at the list to the mark's end: the
/// list has exactly one new key in the end, and nothing is missing on the way.
#[test]
fn a_new_key_cut_off_anywhere_is_finished_later() {
    at_every_step(20, renewed_cut_off_after);
}

fn renewed_cut_off_after(step: usize) -> Option<bool> {
    let server = Server::start_discoverable()?;
    let (mut alice, mut bob, list) = shared(&server);
    write_title(&server, &mut alice, &list, "Bread");
    settle(&server, &mut [&mut alice, &mut bob]);
    let (_, master) = server.log_in(&Account::of(&email("alice"), &PW, &alice.user_id));
    mark(&server, &list, 1);
    // Steps count within a run, so one that gets through leaves the rest for the next.
    let mut left = step;
    let mut cut = false;
    'open: for _ in 0..6 {
        alice.clock.advance(11 * 60_000);
        for turn in 0..3 {
            let now = alice.now();
            let event = match turn {
                0 => ensydo_core::Event::Sync(ensydo_core::features::sync::Event::Sync { now }),
                1 => ensydo_core::Event::Sharing(SharingEvent::ReceiveShares { now, ask: None }),
                _ => ensydo_core::Event::Sharing(SharingEvent::Refresh { now }),
            };
            alice.kill_after_writes = Some(left);
            alice.run(&server, event);
            if alice.killed {
                cut = true;
                break 'open;
            }
            left -= alice.written;
        }
        assert_eq!(titles(&bob, &list), ["Bread", "Milk"], "after {step}");
        open_a_while(&server, &mut bob);
    }
    alice.reopen(master);
    assert_eq!(alice.open(&server), None);
    follow(&server, &mut alice, "alice");
    // Bob comes first: nothing he had is gone.
    assert_eq!(bob.sync(&server), None);
    assert_eq!(titles(&bob, &list), ["Bread", "Milk"], "after {step}");
    a_while(&server, &mut [&mut alice, &mut bob]);
    done(&server, &[&alice, &bob], &list, 2, &["Bread", "Milk"]);
    Some(cut)
}

/// While an invitation is open, the list waits; joined or declined, it goes on, and whoever joined
/// has everything.
#[test]
fn a_list_waits_for_an_invitations_answer() {
    for joins in [true, false] {
        let Some(server) = Server::start_discoverable() else {
            return;
        };
        let (mut alice, mut bob, list) = shared(&server);
        settle(&server, &mut [&mut alice, &mut bob]);
        let mut carol = sign_up(&server, &alice.clock.clone(), "carol");
        open(&server, &mut carol);
        let out = invite(&server, &mut alice, &list, "carol", None);
        assert!(matches!(out, Outcome::Invited { .. }), "{out:?}");
        mark(&server, &list, 1);
        a_while(&server, &mut [&mut alice, &mut bob]);
        assert_eq!(key_version(&alice, &list), 1);
        let share_id = invitation(&server, &mut carol).share_id;
        if joins {
            let out = accept(&server, &mut carol, &share_id);
            assert!(matches!(out, Outcome::Joined { .. }), "{out:?}");
            follow(&server, &mut carol, "carol");
        } else {
            let event = SharingEvent::Decline {
                now: carol.now(),
                share_id,
            };
            carol.sharing(&server, &event);
        }
        a_while(&server, &mut [&mut alice, &mut bob, &mut carol]);
        done(&server, &[&alice, &bob], &list, 2, &["Milk"]);
        if joins {
            done(&server, &[&carol], &list, 2, &["Milk"]);
        }
    }
}

/// Alice's app looks after its lists; just before its request `step` (from 0) another phone does
/// something. Whether there was such a request.
fn meanwhile(
    server: &Server,
    alice: &mut Phone,
    step: usize,
    other: &Rc<RefCell<Phone>>,
    list: &str,
    does: fn(&Server, &mut Phone, &str),
) -> bool {
    alice.clock.advance(11 * 60_000);
    let (other, id) = (Rc::clone(other), list.to_owned());
    alice.before_skip = step;
    alice.before = Some((
        String::new(),
        Box::new(move |server| does(server, &mut other.borrow_mut(), &id)),
    ));
    assert_eq!(alice.sync(server), None);
    let now = alice.now();
    alice.sharing(server, &SharingEvent::Refresh { now });
    let there = alice.before.take().is_none();
    alice.before_skip = 0;
    there
}

/// [`meanwhile`], where Alice's app makes the list's key.
fn made_while(
    server: &Server,
    alice: &mut Phone,
    step: usize,
    other: &Rc<RefCell<Phone>>,
    list: &str,
    does: fn(&Server, &mut Phone, &str),
) -> bool {
    let there = meanwhile(server, alice, step, other, list, does);
    if !there {
        assert_eq!(key_version(alice, list), 2);
    }
    there
}

/// Two of Alice's devices look after two lists with Bob at once: still one at a time for him.
#[test]
fn two_devices_at_once_take_one_list_at_a_time() {
    at_every_step(8, one_of_two_at);
}

fn one_of_two_at(step: usize) -> Option<bool> {
    let server = Server::start_discoverable()?;
    let (mut alice, mut bob, first) = shared(&server);
    closed(&server, &mut alice, "alice");
    let second = with_bob_too(&server, &mut alice, &mut bob);
    let tablet = Rc::new(RefCell::new(tablet(&server, &alice)));
    settle(
        &server,
        &mut [&mut alice, &mut bob, &mut tablet.borrow_mut()],
    );
    mark(&server, &first, 1);
    mark(&server, &second, 1);
    let there = meanwhile(
        &server,
        &mut alice,
        step,
        &tablet,
        &first,
        |server, tablet, _| {
            assert_eq!(tablet.sync(server), None);
            let now = tablet.now();
            tablet.sharing(server, &SharingEvent::Refresh { now });
        },
    );
    let mut tablet = tablet.borrow_mut();
    // Bob's app is closed.
    a_while(&server, &mut [&mut alice, &mut tablet]);
    for phone in [&alice, &tablet] {
        let versions = [&first, &second].map(|list| key_version(phone, list));
        assert_eq!(versions[0] + versions[1], 3, "{versions:?} after {step}");
    }
    a_while(&server, &mut [&mut alice, &mut tablet, &mut bob]);
    let phones = [&alice, &tablet, &bob];
    done(&server, &phones, &first, 2, &["Milk"]);
    done(&server, &phones, &second, 2, &["Tent"]);
    Some(there)
}

/// Alice's tablet, open.
fn tablet(server: &Server, alice: &Phone) -> Phone {
    let mut tablet = Phone::new(&alice.clock, "alice-tablet");
    let out = tablet.sign_in(server, &email("alice"), &PW);
    assert!(matches!(out, AccountOutcome::SignedIn { .. }), "{out:?}");
    assert_eq!(tablet.open(server), None);
    follow(server, &mut tablet, "alice");
    assert_eq!(tablet.sync(server), None);
    assert!(tablet.warnings.is_empty(), "{:?}", tablet.warnings);
    tablet
}

/// Two of Alice's devices see the mark and make the key at once: one of the two is the list's,
/// on both and for Bob.
#[test]
fn two_devices_at_once_make_one_key() {
    at_every_step(8, made_twice_at);
}

fn made_twice_at(step: usize) -> Option<bool> {
    let server = Server::start_discoverable()?;
    let (mut alice, mut bob, list) = shared(&server);
    write_title(&server, &mut alice, &list, "Bread");
    let tablet = Rc::new(RefCell::new(tablet(&server, &alice)));
    settle(
        &server,
        &mut [&mut alice, &mut bob, &mut tablet.borrow_mut()],
    );
    mark(&server, &list, 1);
    let there = made_while(
        &server,
        &mut alice,
        step,
        &tablet,
        &list,
        |server, tablet, _| {
            assert_eq!(tablet.sync(server), None);
            let now = tablet.now();
            tablet.sharing(server, &SharingEvent::Refresh { now });
        },
    );
    if !there {
        return Some(false);
    }
    let mut tablet = tablet.borrow_mut();
    a_while(&server, &mut [&mut alice, &mut tablet, &mut bob]);
    done(
        &server,
        &[&alice, &tablet, &bob],
        &list,
        2,
        &["Bread", "Milk"],
    );
    let content = |phone: &Phone| phone.store.get(&task(1)).unwrap().unwrap().payload;
    assert_eq!(content(&alice), content(&bob));
    assert_eq!(content(&tablet), content(&bob));
    Some(true)
}

/// Another device of Alice's, and one of Bob's, wrote and moved things offline under the key
/// before. They come back after everything is done: all of it reaches everyone.
#[test]
fn what_was_written_offline_under_the_key_before_arrives() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = shared(&server);
    write_title(&server, &mut alice, &list, "Bread");
    let now = bob.now();
    let inbox = ensydo_core::features::lists::Event::EnsureInbox { now };
    bob.run(&server, ensydo_core::Event::Lists(inbox));
    assert_eq!(bob.sync(&server), None);
    let mut tablet = tablet(&server, &alice);
    let mut bobs_old = Phone::new(&alice.clock, "bob-old");
    let out = bobs_old.sign_in(&server, &email("bob"), &PW);
    assert!(matches!(out, AccountOutcome::SignedIn { .. }), "{out:?}");
    assert_eq!(bobs_old.open(&server), None);
    follow(&server, &mut bobs_old, "bob");
    settle(
        &server,
        &mut [&mut alice, &mut bob, &mut tablet, &mut bobs_old],
    );

    tablet.offline = true;
    bobs_old.offline = true;
    offline_write(&server, &mut tablet, &list, &task(7), "From the tablet");
    offline_write(&server, &mut tablet, &list, &task(1), "Oat milk");
    offline_write(
        &server,
        &mut bobs_old,
        &list,
        &task(8),
        "From the old phone",
    );
    move_to_inbox(&server, &mut bobs_old, &list);

    mark(&server, &list, 1);
    a_while(&server, &mut [&mut alice, &mut bob]);
    done(&server, &[&alice, &bob], &list, 2, &["Bread", "Milk"]);

    tablet.offline = false;
    bobs_old.offline = false;
    a_while(
        &server,
        &mut [&mut bobs_old, &mut tablet, &mut alice, &mut bob],
    );
    let all = ["From the old phone", "From the tablet", "Oat milk"];
    done(&server, &[&alice, &bob, &tablet, &bobs_old], &list, 2, &all);
    // What he moved is in his inbox, on both his phones.
    for phone in [&bob, &bobs_old] {
        let moved = phone.store.all().unwrap().into_iter().filter(|r| {
            r.space_id != list
                && r.payload
                    .as_ref()
                    .is_some_and(|p| p["type"] == "item" && p["fields"]["title"] == "Bread")
        });
        assert_eq!(moved.count(), 1);
    }
}

/// An edit without a network.
fn offline_write(server: &Server, phone: &mut Phone, list: &str, id: &str, title: &str) {
    let write = ensydo_core::features::sync::Event::Write {
        now: phone.now(),
        record: ensydo_kernel::sync::engine::RecordRef {
            space_id: list.to_owned(),
            id: id.to_owned(),
            key_id: String::new(),
        },
        fields: obj(json!({ "title": title, "order": "a5" })),
    };
    phone.run(server, ensydo_core::Event::Sync(write));
    assert_eq!(phone.title(id), Some(json!(title)));
}

/// Bob was offline with edits while the key was made. Until his app has it, he sees everything
/// from before and loses nothing; what's new comes with it.
#[test]
fn a_member_who_gets_the_key_late_misses_nothing() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = shared(&server);
    write_title(&server, &mut alice, &list, "Bread");
    settle(&server, &mut [&mut alice, &mut bob]);
    closed(&server, &mut bob, "bob");
    bob.offline = true;
    offline_write(&server, &mut bob, &list, &task(8), "Eggs");
    mark(&server, &list, 1);
    a_while(&server, &mut [&mut alice]);
    assert_eq!(key_version(&alice, &list), 2);
    // Not done: he doesn't hold it, and what he can read stays as it is.
    assert_eq!(marked(&server, &list), 1);
    put(
        &server,
        &mut alice,
        &list,
        &task(9),
        json!({ "title": "Salt", "order": "a9" }),
    );

    bob.offline = false;
    for _ in 0..3 {
        assert_eq!(bob.sync(&server), None);
        assert_eq!(key_version(&bob, &list), 1);
        assert_eq!(titles(&bob, &list), ["Bread", "Eggs", "Milk"]);
        open_a_while(&server, &mut alice);
    }
    assert_eq!(titles(&alice, &list), ["Bread", "Eggs", "Milk", "Salt"]);
    take_keys(&server, &mut bob);
    let all = ["Bread", "Eggs", "Milk", "Salt"];
    assert_eq!(titles(&bob, &list), all);
    a_while(&server, &mut [&mut bob, &mut alice]);
    done(&server, &[&alice, &bob], &list, 2, &all);
}

/// Bob, an editor, invites Carol while the key is made: she joins later and has everything.
#[test]
fn someone_invited_while_the_key_is_made_has_everything() {
    at_every_step(8, invited_at);
}

fn invited_at(step: usize) -> Option<bool> {
    let server = Server::start_discoverable()?;
    let (mut alice, mut bob, list) = shared(&server);
    settle(&server, &mut [&mut alice, &mut bob]);
    let mut carol = sign_up(&server, &alice.clock.clone(), "carol");
    open(&server, &mut carol);
    mark(&server, &list, 1);
    let bob = Rc::new(RefCell::new(bob));
    let there = made_while(
        &server,
        &mut alice,
        step,
        &bob,
        &list,
        |server, bob, list| {
            let out = invite(server, bob, list, "carol", None);
            assert!(matches!(out, Outcome::Invited { .. }), "{out:?}");
        },
    );
    if !there {
        return Some(false);
    }
    let mut bob = bob.borrow_mut();
    a_while(&server, &mut [&mut alice, &mut bob]);
    let share_id = invitation(&server, &mut carol).share_id;
    let out = accept(&server, &mut carol, &share_id);
    assert!(matches!(out, Outcome::Joined { .. }), "{step}: {out:?}");
    follow(&server, &mut carol, "carol");
    a_while(&server, &mut [&mut carol, &mut alice, &mut bob]);
    done(&server, &[&alice, &bob, &carol], &list, 2, &["Milk"]);
    Some(true)
}

/// Bob leaves while the key is made: he doesn't get what comes after, and nobody else is out.
#[test]
fn someone_leaving_while_the_key_is_made() {
    at_every_step(8, left_at);
}

fn left_at(step: usize) -> Option<bool> {
    let server = Server::start_discoverable()?;
    let (mut alice, mut bob, list) = shared(&server);
    let mut carol = joined(&server, &mut alice, &list, "carol");
    settle(&server, &mut [&mut alice, &mut bob, &mut carol]);
    mark(&server, &list, 1);
    let bob = Rc::new(RefCell::new(bob));
    let there = made_while(
        &server,
        &mut alice,
        step,
        &bob,
        &list,
        |server, bob, list| {
            let event = SharingEvent::Leave {
                now: bob.now(),
                list: list.to_owned(),
            };
            bob.sharing(server, &event);
        },
    );
    if !there {
        return Some(false);
    }
    a_while(&server, &mut [&mut alice, &mut carol]);
    put(
        &server,
        &mut alice,
        &list,
        &task(9),
        json!({ "title": "Salt", "order": "a9" }),
    );
    a_while(&server, &mut [&mut alice, &mut carol]);
    let version = key_version(&alice, &list);
    assert!((2..=3).contains(&version), "{step}: {version}");
    done(
        &server,
        &[&alice, &carol],
        &list,
        version,
        &["Milk", "Salt"],
    );
    let bob = bob.borrow();
    assert_eq!(role_on_server(&server, &bob.user_id, &list), "");
    assert!(
        key_version(&bob, &list) < version,
        "{step}: Bob has the key"
    );
    Some(true)
}

/// The server is put back to a dump from before the key; Alice's tablet, which wasn't on since,
/// comes first. The list ends with one key for everyone, and nothing is missing.
#[test]
fn a_server_restored_from_before_the_key() {
    let Some(mut server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = shared(&server);
    write_title(&server, &mut alice, &list, "Bread");
    let mut tablet = tablet(&server, &alice);
    settle(&server, &mut [&mut alice, &mut bob, &mut tablet]);
    mark(&server, &list, 1);
    server.exec(
        "create schema was; do $$ declare t text; begin
         for t in select tablename from pg_tables where schemaname = 'public' loop
           execute format('create table was.%I as table public.%I', t, t); end loop; end $$",
    );
    a_while(&server, &mut [&mut alice, &mut bob]);
    put(
        &server,
        &mut alice,
        &list,
        &task(9),
        json!({ "title": "Salt", "order": "a9" }),
    );
    assert_eq!(bob.sync(&server), None);
    let all = ["Bread", "Milk", "Salt"];
    done(&server, &[&alice, &bob], &list, 2, &all);

    server.exec(
        "set session_replication_role = replica; do $$ declare t text; c text; begin
         for t in select tablename from pg_tables where schemaname = 'public' loop
           select string_agg(quote_ident(attname), ',') into c from pg_attribute
             where attrelid = format('public.%I', t)::regclass and attnum > 0
               and not attisdropped and attgenerated = '';
           execute format('delete from public.%I', t);
           if t <> 'sync_epoch' then
             execute format('insert into public.%I (%s) overriding system value select %s from was.%I', t, c, c, t);
           end if;
         end loop; end $$; set session_replication_role = origin",
    );
    server.restart();
    assert_eq!(marked(&server, &list), 1);
    a_while(&server, &mut [&mut tablet, &mut alice, &mut bob]);
    // (They say that records and keys came back as they were in the dump.)
    for phone in [&mut alice, &mut bob, &mut tablet] {
        phone.warnings.clear();
    }
    let version = key_version(&alice, &list);
    done(&server, &[&alice, &bob, &tablet], &list, version, &all);
    assert!((2..=3).contains(&version), "{version}");
}

/// A task in the trash, and a list put away, while the key is made: back afterwards, for everyone.
#[test]
fn what_was_in_the_trash_comes_back_under_the_new_key() {
    let Some(server) = Server::start_discoverable() else {
        return;
    };
    let (mut alice, mut bob, list) = shared(&server);
    write_title(&server, &mut alice, &list, "Bread");
    let gone = json!({ "deletedAt": "2026-01-01T00:00:00.000Z" });
    put(&server, &mut alice, &list, &task(2), gone);
    settle(&server, &mut [&mut alice, &mut bob]);
    mark(&server, &list, 1);
    a_while(&server, &mut [&mut alice, &mut bob]);
    put(
        &server,
        &mut bob,
        &list,
        &task(2),
        json!({ "deletedAt": null }),
    );
    a_while(&server, &mut [&mut alice, &mut bob]);
    done(&server, &[&alice, &bob], &list, 2, &["Bread", "Milk"]);
    let deleted = |phone: &Phone| {
        phone.store.get(&task(2)).unwrap().unwrap().payload.unwrap()["fields"]["deletedAt"].clone()
    };
    assert_eq!((deleted(&alice), deleted(&bob)), (Value::Null, Value::Null));

    for put_away in ["archivedAt", "deletedAt"] {
        let server = Server::start_discoverable().unwrap();
        let (mut alice, mut bob, area, list) = area_with_a_list(&server, Some(put_away));
        put(
            &server,
            &mut alice,
            &list,
            &task(5),
            json!({ "title": "Had", "order": "a0" }),
        );
        settle(&server, &mut [&mut alice, &mut bob]);
        let (before, was) = (key_version(&alice, &list), titles(&bob, &list));
        for space in [&list, &area] {
            mark(&server, space, 1);
        }
        a_while(&server, &mut [&mut alice, &mut bob]);
        a_while(&server, &mut [&mut alice, &mut bob]);
        put(&server, &mut alice, &list, &list, json!({ put_away: null }));
        a_while(&server, &mut [&mut alice, &mut bob]);
        let was: Vec<&str> = was.iter().map(String::as_str).collect();
        done(&server, &[&alice, &bob], &list, before + 1, &was);
        assert_eq!(marked(&server, &area), 0);
    }
}

/// Alice hands a waiting list to Bob, and her app is closed on the way: whoever owns it in the end
/// makes its key.
#[test]
fn a_waiting_list_handed_over() {
    at_every_step(4, handed_over_at);
}

/// Whether her app noted whom the list goes to.
fn handing_over(alice: &Phone, list: &str) -> bool {
    alice.store.all().unwrap().into_iter().any(|r| {
        r.payload.is_some_and(|p| {
            p["type"] == "owner"
                && p["fields"]["list"] == json!(list)
                && p["fields"].get("next").is_some_and(Value::is_string)
        })
    })
}

fn handed_over_at(step: usize) -> Option<bool> {
    let server = Server::start_discoverable()?;
    let (mut alice, mut bob, list) = shared(&server);
    settle(&server, &mut [&mut alice, &mut bob]);
    mark(&server, &list, 1);
    let hand_over = |now| SharingEvent::MakeOwner {
        now,
        list: list.clone(),
        user: bob.user_id.clone(),
    };
    let event = hand_over(alice.now());
    let again = hand_over(alice.now());
    let cut = cut_after(&server, &mut alice, "alice", step, event);
    // (Its sign-in for the key is no device.)
    mark(&server, &list, 1);
    follow(&server, &mut alice, "alice");
    a_while(&server, &mut [&mut alice, &mut bob]);
    // A handover that's open stays so until she does it again, and the list waits that long.
    if role_on_server(&server, &alice.user_id, &list) == "owner" {
        if handing_over(&alice, &list) {
            assert_eq!(key_version(&alice, &list), 1, "after {step}");
        }
        let out = alice.sharing(&server, &again);
        assert_eq!(
            role_on_server(&server, &bob.user_id, &list),
            "owner",
            "after {step}: {out:?}"
        );
        a_while(&server, &mut [&mut alice, &mut bob]);
    }
    let version = key_version(&alice, &list);
    assert!((2..=3).contains(&version), "after {step}: {version}");
    done(&server, &[&alice, &bob], &list, version, &["Milk"]);
    Some(cut)
}

/// What Bob hears of others' changes, as his app shows it: how many are new in For you, and what's
/// to be told.
fn heard(server: &Server, bob: &mut Phone) -> (u32, Vec<String>) {
    use ensydo_core::screens::{Event as ScreensEvent, Screen, ScreenKey};
    let key = ScreenKey::Updates {
        opened: bob.now(),
        limit: 0,
    };
    for key in [&key, &ScreenKey::Notices] {
        let show = ScreensEvent::Show { key: key.clone() };
        bob.run(server, ensydo_core::Event::Screens(show));
    }
    let Some(Screen::Updates(updates)) = bob.core.screen(&key) else {
        panic!("no For you");
    };
    let fresh = updates.fresh;
    let Some(Screen::Notices(notices)) = bob.core.screen(&ScreenKey::Notices) else {
        panic!("no notices");
    };
    let told = notices.events.iter().map(|e| e.key.clone()).collect();
    let hide = ScreensEvent::Hide { key };
    bob.run(server, ensydo_core::Event::Screens(hide));
    (fresh, told)
}

/// Everything in the list goes to the server again, and nobody is told of anything again: what
/// was looked at stays so, also what someone wrote whose clock is ahead.
#[test]
fn nothing_is_news_again() {
    for ahead in [0, 5 * 60_000] {
        let Some(server) = Server::start_discoverable() else {
            return;
        };
        let (mut alice, mut bob, list) = shared(&server);
        alice.clock = alice.clock.off_by(ahead);
        heard(&server, &mut bob);
        let all = ensydo_core::features::lists::Event::Notify {
            now: bob.now(),
            id: list.clone(),
            level: ensydo_types::payload::NotifyLevel::All,
        };
        bob.run(&server, ensydo_core::Event::Lists(all));
        write_title(&server, &mut alice, &list, "Bread");
        let comment = ensydo_core::features::comments::Event::Add {
            now: alice.now(),
            task_id: task(1),
            body: "Two of them".into(),
        };
        alice.run(&server, ensydo_core::Event::Comments(comment));
        settle(&server, &mut [&mut alice, &mut bob]);
        alice.clock.advance(20 * 60_000);
        settle(&server, &mut [&mut alice, &mut bob]);
        let (fresh, told) = heard(&server, &mut bob);
        assert!(fresh > 0 && !told.is_empty(), "{fresh} {told:?}");
        let events = [
            ensydo_core::Event::Updates(ensydo_core::features::updates::Event::Look {
                now: bob.now(),
                spaces: vec![list.clone()],
            }),
            ensydo_core::Event::Screens(ensydo_core::screens::Event::NoticesTold { keys: told }),
        ];
        for event in events {
            bob.run(&server, event);
        }
        settle(&server, &mut [&mut alice, &mut bob]);
        assert_eq!(heard(&server, &mut bob), (0, vec![]), "before");

        mark(&server, &list, 1);
        for _ in 0..6 {
            open_a_while(&server, &mut alice);
            open_a_while(&server, &mut bob);
            assert_eq!(heard(&server, &mut bob), (0, vec![]), "ahead {ahead}");
        }
        assert_eq!(heard(&server, &mut alice), (0, vec![]));
        done(&server, &[&alice, &bob], &list, 2, &["Bread", "Milk"]);
    }
}
