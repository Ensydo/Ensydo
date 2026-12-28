//! keys.rs and sodium.rs against what TS computes (`fixtures/keys.fixture.json`, written by
//! `packages/kernel/test/rust-kernel-fixtures.test.ts`), and the behaviour `keys.test.ts` checks.

#![cfg(test)]

use ensydo_kernel::encoding::{from_base64, to_hex};
use ensydo_kernel::keys::{self, KeyError, SealedKey, record_ids};
use ensydo_kernel::legacy_labels::{self, old_keyed_record_ids};
use ensydo_kernel::random::Random;
use ensydo_kernel::sodium;
use ensydo_types::keys::{KdfAlg, KdfParams, KeyBlob, LoginLabels, PasskeySlot, UnlockSlot};
use serde_json::Value;

const FIXTURES: &str = include_str!("../fixtures/keys.fixture.json");

fn fixtures() -> Value {
    serde_json::from_str(FIXTURES).unwrap()
}

fn unhex(v: &Value) -> Vec<u8> {
    let s = v.as_str().unwrap().as_bytes();
    s.chunks(2)
        .map(|pair| u8::from_str_radix(std::str::from_utf8(pair).unwrap(), 16).unwrap())
        .collect()
}

fn s(v: &Value) -> &str {
    v.as_str().unwrap()
}

/// The inputs the fixture writer uses (`bytes(n, from)`).
fn bytes(n: usize, from: usize) -> Vec<u8> {
    (0..n)
        .map(|i| u8::try_from((from + i * 7) & 0xff).unwrap())
        .collect()
}

/// A seeded source (xorshift), for repeatable tests.
struct Seeded(u64);
impl Random for Seeded {
    fn fill(&mut self, dest: &mut [u8]) {
        for b in dest {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            *b = self.0.to_le_bytes()[0];
        }
    }
}

const FAST: KdfParams = KdfParams {
    alg: KdfAlg::Argon2id13,
    opslimit: 2,
    memlimit: 64 * 1024,
};
const MIB: u64 = 1024 * 1024;

#[test]
fn generichash_matches_libsodium() {
    for case in fixtures()["sodium"]["generichash"].as_array().unwrap() {
        let input = unhex(&case["input"]);
        let key = case["key"].as_str().map(|_| unhex(&case["key"]));
        let out = match case["len"].as_u64().unwrap() {
            16 => sodium::generichash16(&[&input], key.as_deref())
                .unwrap()
                .to_vec(),
            _ => sodium::generichash32(&[&input], key.as_deref())
                .unwrap()
                .to_vec(),
        };
        assert_eq!(out, unhex(&case["out"]), "{case}");
    }
}

#[test]
fn kdf_matches_libsodium() {
    for case in fixtures()["sodium"]["kdf"].as_array().unwrap() {
        let out = sodium::kdf_derive_from_key(
            case["id"].as_u64().unwrap(),
            s(&case["ctx"]),
            &unhex(&case["key"]),
        )
        .unwrap();
        assert_eq!(out.to_vec(), unhex(&case["out"]), "{case}");
    }
    assert!(sodium::kdf_derive_from_key(1, "short", &[0; 32]).is_err());
    assert!(sodium::kdf_derive_from_key(1, "ensyauth", &[0; 31]).is_err());
}

#[test]
fn aead_matches_libsodium_both_ways() {
    for case in fixtures()["sodium"]["aead"].as_array().unwrap() {
        let (key, nonce, aad) = (
            unhex(&case["key"]),
            unhex(&case["nonce"]),
            unhex(&case["aad"]),
        );
        let ct = sodium::aead_encrypt(&unhex(&case["plaintext"]), &aad, &nonce, &key).unwrap();
        assert_eq!(ct, unhex(&case["ciphertext"]));
        let pt = sodium::aead_decrypt(&ct, &aad, &nonce, &key).unwrap();
        assert_eq!(*pt, unhex(&case["plaintext"]));
        let mut tampered = ct.clone();
        tampered[0] ^= 1;
        assert_eq!(
            sodium::aead_decrypt(&tampered, &aad, &nonce, &key),
            Err(sodium::SodiumError::Decrypt)
        );
        assert_eq!(
            sodium::aead_decrypt(&ct, b"other", &nonce, &key),
            Err(sodium::SodiumError::Decrypt)
        );
    }
}

#[test]
fn pwhash_matches_libsodium() {
    for case in fixtures()["sodium"]["pwhash"].as_array().unwrap() {
        let out = sodium::pwhash(
            &unhex(&case["password"]),
            &unhex(&case["salt"]),
            u32::try_from(case["opslimit"].as_u64().unwrap()).unwrap(),
            case["memlimit"].as_u64().unwrap(),
        )
        .unwrap();
        assert_eq!(out.to_vec(), unhex(&case["out"]), "{case}");
    }
    assert_eq!(
        sodium::pwhash(b"x", &[0; 15], 1, 8192),
        Err(sodium::SodiumError::InvalidUsage)
    );
}

#[test]
fn box_seed_keypair_matches_libsodium() {
    for case in fixtures()["sodium"]["boxSeedKeypair"].as_array().unwrap() {
        let (public, secret) = sodium::box_seed_keypair(&unhex(&case["seed"])).unwrap();
        assert_eq!(public.to_vec(), unhex(&case["publicKey"]));
        assert_eq!(secret.to_vec(), unhex(&case["secretKey"]));
    }
}

#[test]
fn derives_the_keys_ts_derives() {
    let f = &fixtures()["keys"];
    let mk = unhex(&f["masterKey"]);
    let id_key = keys::derive_id_key(&mk).unwrap();
    assert_eq!(id_key.to_vec(), unhex(&f["idKey"]));
    assert_eq!(
        legacy_labels::derive_old_id_key(&mk).unwrap().to_vec(),
        unhex(&f["oldIdKey"])
    );
    assert_eq!(
        keys::list_id_key_for(id_key.as_slice(), "list-1")
            .unwrap()
            .to_vec(),
        unhex(&f["listIdKey"])
    );
    let identity = keys::derive_identity(&mk).unwrap();
    assert_eq!(identity.public_key, s(&f["identity"]["publicKey"]));
    assert_eq!(
        identity.secret_key.to_vec(),
        unhex(&f["identity"]["secretKey"])
    );
    let reminder = keys::derive_reminder_key(&mk).unwrap();
    assert_eq!(reminder.to_vec(), unhex(&f["reminderKey"]));
    assert_eq!(
        keys::reminder_token(reminder.as_slice(), "item-1", 1_700_000_000_000).unwrap(),
        s(&f["reminderToken"])
    );
    // '2026-12-13T10:00:00.000Z', as Date.parse reads it.
    assert_eq!(
        keys::reminder_token(reminder.as_slice(), "item-1", 1_797_156_000_000).unwrap(),
        s(&f["reminderTokenIso"])
    );
    assert_eq!(
        keys::fingerprint(&identity.public_key, None).unwrap(),
        s(&f["fingerprintV1"])
    );
    assert_eq!(
        keys::fingerprint(&identity.public_key, Some("")).unwrap(),
        s(&f["fingerprintV1"])
    );
    assert_eq!(
        keys::fingerprint(&identity.public_key, Some(s(&f["kemPublicKey"]))).unwrap(),
        s(&f["fingerprintV2"])
    );
    assert_eq!(
        keys::passkey_wrapping_key(&bytes(32, 9), "ensypkey")
            .unwrap()
            .to_vec(),
        unhex(&f["passkeyWrappingKey"])
    );
    assert_eq!(
        keys::passkey_wrapping_key(&bytes(32, 11), "todopkey")
            .unwrap()
            .to_vec(),
        unhex(&f["oldPasskeyWrappingKey"])
    );
    assert_eq!(
        keys::passkey_wrapping_key(&[0; 31], "ensypkey"),
        Err(KeyError::WrongPasskey)
    );
    assert_eq!(
        keys::agent_pairing_auth(s(&f["agentCode"])).unwrap(),
        s(&f["agentPairingAuth"])
    );
    assert_eq!(
        keys::agent_pairing_auth(&format!(" {}\n", s(&f["agentCode"]))).unwrap(),
        s(&f["agentPairingAuth"])
    );
    assert_eq!(
        keys::agent_pairing_auth("AAEC"),
        Err(KeyError::WrongAgentCode)
    );
    assert_eq!(
        keys::api_key_auth(s(&f["apiKey"])).unwrap(),
        s(&f["apiKeyAuth"])
    );
    assert_eq!(
        keys::api_key_auth("ensydo_key_AA=="),
        Err(KeyError::WrongApiKey)
    );
    assert_eq!(
        keys::api_key_auth(&s(&f["apiKey"]).replace("ensydo_key_", "todo_key_")),
        Err(KeyError::WrongApiKey)
    );
    assert_eq!(
        keys::agent_key_auth(s(&f["agentKey"])).unwrap(),
        s(&f["agentKeyAuth"])
    );
    // An API key isn't an agent key, nor the other way round.
    let body = s(&f["agentKey"]).replace("ensydo_agent_", "");
    assert_eq!(
        keys::agent_key_auth(&format!("ensydo_key_{body}")),
        Err(KeyError::WrongApiKey)
    );
    assert_eq!(
        keys::api_key_auth(s(&f["agentKey"])),
        Err(KeyError::WrongApiKey)
    );
}

#[test]
fn derives_the_login_keys_ts_derives() {
    let f = &fixtures()["keys"]["login"];
    let kdf: KdfParams = serde_json::from_value(f["kdf"].clone()).unwrap();
    let now = keys::derive_login_keys(s(&f["email"]), s(&f["password"]), &kdf).unwrap();
    assert_eq!(now.auth_key, s(&f["authKey"]));
    assert_eq!(now.wrap_key.to_vec(), unhex(&f["wrapKey"]));
    let old =
        legacy_labels::derive_old_login_keys("alice@example.com", s(&f["password"]), &kdf).unwrap();
    assert_eq!(old.auth_key, s(&f["oldAuthKey"]));
    assert_eq!(old.wrap_key.to_vec(), unhex(&f["oldWrapKey"]));
    // The email is trimmed and lower-cased, the password NFKC-normalized.
    let decomposed = "pa\u{308}sswo\u{308}rd";
    let again = keys::derive_login_keys("alice@example.com", decomposed, &kdf).unwrap();
    assert_eq!(again.auth_key, now.auth_key);
    let params = ensydo_types::keys::LoginParams {
        kdf,
        labels: LoginLabels::Legacy,
    };
    let all = legacy_labels::derive_all_login_keys("alice@example.com", s(&f["password"]), &params)
        .unwrap();
    assert_eq!(all.old.unwrap().auth_key, s(&f["oldAuthKey"]));
    let params = ensydo_types::keys::LoginParams {
        kdf,
        labels: LoginLabels::Ensydo,
    };
    assert!(
        legacy_labels::derive_all_login_keys("alice@example.com", "x", &params)
            .unwrap()
            .old
            .is_none()
    );
}

#[test]
fn parses_recovery_keys_as_ts() {
    let f = &fixtures()["keys"]["recovery"];
    let typed = s(&f["typed"]);
    assert_eq!(
        *keys::parse_recovery_key(typed).unwrap(),
        unhex(&f["bytes"])
    );
    assert_eq!(
        *keys::parse_recovery_key(s(&f["lookAlikes"])).unwrap(),
        unhex(&f["bytes"])
    );
    assert!(keys::same_recovery_key(typed, s(&f["lookAlikes"])));
    assert!(!keys::same_recovery_key(typed, "nope"));
    assert_eq!(
        keys::recovery_wrapping_key(typed, keys::RECOVERY_LABEL)
            .unwrap()
            .to_vec(),
        unhex(&f["wrappingKey"])
    );
    assert_eq!(
        keys::recovery_wrapping_key(typed, legacy_labels::OLD_LABELS.recovery_key)
            .unwrap()
            .to_vec(),
        unhex(&f["oldWrappingKey"])
    );
    for bad in [
        "",
        "ABCD",
        "UUUU-UUUU-UUUU-UUUU-UUUU-UUUU-UUUU-UUUU",
        "ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345-67890",
    ] {
        assert_eq!(
            keys::parse_recovery_key(bad),
            Err(KeyError::MalformedRecoveryKey),
            "{bad}"
        );
    }
    let made = keys::generate_recovery_key(&mut Seeded(7)).unwrap();
    assert_eq!(made.len(), 39);
    assert_eq!(made.matches('-').count(), 7);
    assert_eq!(keys::parse_recovery_key(&made).unwrap().len(), 20);
}

#[test]
fn derives_the_record_ids_ts_derives() {
    let f = &fixtures()["keys"];
    let ids = &f["ids"];
    let mk = unhex(&f["masterKey"]);
    let id_key = keys::derive_id_key(&mk).unwrap();
    let id_key = id_key.as_slice();
    let old_id_key = legacy_labels::derive_old_id_key(&mk).unwrap();
    let list_id_key = keys::list_id_key_for(id_key, "list-1").unwrap();
    assert_eq!(
        keys::derived_id("ensydo test", "a:b").unwrap(),
        s(&ids["derived"])
    );
    assert_eq!(
        keys::moved_record_id("rec-1", "under-1").unwrap(),
        s(&ids["moved"])
    );
    assert_eq!(
        keys::occurrence_record_id("item-1", "2026-12-13", "hlc-1").unwrap(),
        s(&ids["occurrence"])
    );
    assert_eq!(
        record_ids::key(id_key, "space-1", 3).unwrap(),
        s(&ids["key"])
    );
    assert_eq!(record_ids::settings(id_key).unwrap(), s(&ids["settings"]));
    assert_eq!(
        record_ids::seen(id_key, "space-1", None).unwrap(),
        s(&ids["seen"])
    );
    assert_eq!(
        record_ids::seen(id_key, "space-1", Some("")).unwrap(),
        s(&ids["seen"])
    );
    assert_eq!(
        record_ids::seen(id_key, "space-1", Some("epoch-1")).unwrap(),
        s(&ids["seenEpoch"])
    );
    assert_eq!(
        record_ids::looked(id_key, "space-1", Some("epoch-1")).unwrap(),
        s(&ids["looked"])
    );
    assert_eq!(
        record_ids::invited(id_key, "list-1", "bob@example.com").unwrap(),
        s(&ids["invited"])
    );
    assert_eq!(
        record_ids::member(list_id_key.as_slice(), "user-1").unwrap(),
        s(&ids["member"])
    );
    assert_eq!(
        record_ids::habit_log(list_id_key.as_slice(), "habit-1", "user-1", 2026).unwrap(),
        s(&ids["habitLog"])
    );
    assert_eq!(
        record_ids::folded_area(id_key, "list-1").unwrap(),
        s(&ids["foldedArea"])
    );
    assert_eq!(
        record_ids::personal_area(id_key, "space-p").unwrap(),
        s(&ids["personalArea"])
    );
    assert_eq!(
        old_keyed_record_ids::seen(old_id_key.as_slice(), "space-1", Some("epoch-1")).unwrap(),
        s(&ids["oldSeen"])
    );
    assert_eq!(
        old_keyed_record_ids::member(list_id_key.as_slice(), "user-1").unwrap(),
        s(&ids["oldMember"])
    );
    let old_areas = legacy_labels::old_personal_area_ids(old_id_key.as_slice(), "space-p").unwrap();
    assert_eq!(
        old_areas.to_vec(),
        ids["oldPersonalAreas"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| s(v).to_owned())
            .collect::<Vec<_>>()
    );
    // Keyed IDs say so in their variant bits: the fourth group starts with c or d, todo's e or f.
    assert!(matches!(s(&ids["settings"]).as_bytes()[19], b'c' | b'd'));
    assert!(matches!(s(&ids["oldSeen"]).as_bytes()[19], b'e' | b'f'));
}

#[test]
fn opens_what_ts_sealed() {
    let f = fixtures();
    let mk = unhex(&f["keys"]["masterKey"]);
    let sealed = &f["sealed"];
    let rng = &mut Seeded(1);

    let blob: KeyBlob = serde_json::from_value(sealed["passphrase"]["blob"].clone()).unwrap();
    assert_eq!(
        *keys::unwrap_master_key(rng, &blob, "pässwörd").unwrap(),
        mk
    );
    assert_eq!(
        keys::unwrap_master_key(rng, &blob, "wrong"),
        Err(KeyError::WrongPassphrase)
    );
    let recovery = s(&f["keys"]["recovery"]["typed"]);
    assert_eq!(
        *keys::unwrap_with_recovery_key(&blob, recovery).unwrap(),
        mk
    );
    assert_eq!(
        keys::unwrap_with_recovery_key(&blob, "0000-0000-0000-0000-0000-0000-0000-0000"),
        Err(KeyError::WrongRecoveryKey)
    );
    assert!(!keys::uses_login_key(&blob));

    // todo's labels: opens, and comes back sealed with Ensydo's.
    let old: KeyBlob = serde_json::from_value(sealed["passphrase"]["old"].clone()).unwrap();
    let (opened, relabeled) = keys::open_passphrase_slot(rng, &old, "pässwörd").unwrap();
    assert_eq!(*opened, mk);
    let relabeled = relabeled.unwrap();
    assert_eq!(relabeled.labels, Some(ensydo_types::js::Num));
    let again = keys::key_blob(UnlockSlot::Passphrase(relabeled), old.recovery.clone());
    let (opened, none) = keys::open_passphrase_slot(rng, &again, "pässwörd").unwrap();
    assert_eq!((opened.to_vec(), none), (mk.clone(), None));
    assert_eq!(
        *keys::unwrap_recovery_slot(&old.recovery, recovery).unwrap(),
        mk
    );

    let login = keys::derive_login_keys("alice@example.com", "pässwörd", &FAST).unwrap();
    let old_login =
        legacy_labels::derive_old_login_keys("alice@example.com", "pässwörd", &FAST).unwrap();
    let blob: KeyBlob = serde_json::from_value(sealed["login"]["blob"].clone()).unwrap();
    assert!(keys::uses_login_key(&blob));
    assert_eq!(
        *keys::unwrap_with_login_key(&blob, login.wrap_key.as_slice(), None).unwrap(),
        mk
    );
    let old: KeyBlob = serde_json::from_value(sealed["login"]["old"].clone()).unwrap();
    assert_eq!(
        keys::unwrap_with_login_key(&old, login.wrap_key.as_slice(), None),
        Err(KeyError::WrongPassphrase)
    );
    assert_eq!(
        *keys::unwrap_with_login_key(
            &old,
            login.wrap_key.as_slice(),
            Some(old_login.wrap_key.as_slice())
        )
        .unwrap(),
        mk
    );

    let prf = bytes(32, 9);
    let old_prf = bytes(32, 11);
    let slot: PasskeySlot = serde_json::from_value(sealed["passkey"]["slot"].clone()).unwrap();
    assert_eq!(
        *keys::unwrap_with_passkey(&slot, &prf, "cred-1", None).unwrap(),
        mk
    );
    assert_eq!(
        keys::unwrap_with_passkey(&slot, &prf, "cred-2", None),
        Err(KeyError::WrongPasskey)
    );
    let old: PasskeySlot = serde_json::from_value(sealed["passkey"]["old"].clone()).unwrap();
    assert_eq!(
        keys::unwrap_with_passkey(&old, &prf, "cred-1", None),
        Err(KeyError::WrongPasskey)
    );
    assert_eq!(
        *keys::unwrap_with_passkey(&old, &prf, "cred-1", Some(&old_prf)).unwrap(),
        mk
    );

    let wrapping = bytes(32, 5);
    let sk: SealedKey = serde_json::from_value(sealed["sealedKey"].clone()).unwrap();
    let (key, was_old) = keys::open_key_labelled(&wrapping, &sk, "device:user-1").unwrap();
    assert_eq!((key.to_vec(), was_old), (mk.clone(), false));
    assert!(keys::open_key(&wrapping, &sk, "device:user-2").is_none());
    let sk: SealedKey = serde_json::from_value(sealed["oldSealedKey"].clone()).unwrap();
    assert!(
        keys::open_key_labelled(&wrapping, &sk, "device:user-1")
            .unwrap()
            .1
    );

    let pairing = &sealed["agentPairing"];
    let sealed_pairing: SealedKey = serde_json::from_value(pairing["sealed"].clone()).unwrap();
    let payload =
        keys::open_agent_pairing(s(&pairing["code"]), "agent-1", &sealed_pairing).unwrap();
    assert_eq!(payload.name, "Büro");
    assert_eq!(from_base64(&payload.master_key).unwrap(), mk);
    assert_eq!(payload.owner.email, None);
    assert_eq!(
        keys::agent_pairing_auth(s(&pairing["code"])).unwrap(),
        s(&pairing["auth"])
    );
    assert_eq!(
        keys::open_agent_pairing(s(&pairing["code"]), "agent-2", &sealed_pairing),
        Err(KeyError::WrongAgentCode)
    );

    let api = &sealed["apiKey"];
    let api_sealed: SealedKey = serde_json::from_value(api["sealed"].clone()).unwrap();
    let name: SealedKey = serde_json::from_value(api["name"].clone()).unwrap();
    assert_eq!(
        keys::api_key_auth(s(&api["apiKey"])).unwrap(),
        s(&api["auth"])
    );
    assert_eq!(
        *keys::open_api_key(s(&api["apiKey"]), "user-1", s(&api["id"]), &api_sealed).unwrap(),
        mk
    );
    assert_eq!(
        keys::open_api_key(s(&api["apiKey"]), "user-2", s(&api["id"]), &api_sealed),
        Err(KeyError::WrongApiKey)
    );
    assert_eq!(
        keys::open_api_key_name(&mk, s(&api["id"]), &name).as_deref(),
        Some("CI")
    );
    assert_eq!(
        keys::open_api_key_name(&bytes(32, 0), s(&api["id"]), &name),
        None
    );

    let ak = &sealed["agentKey"];
    let ak_sealed: SealedKey = serde_json::from_value(ak["sealed"].clone()).unwrap();
    let ak_name: SealedKey = serde_json::from_value(ak["name"].clone()).unwrap();
    assert_eq!(
        keys::agent_key_auth(s(&ak["agentKey"])).unwrap(),
        s(&ak["auth"])
    );
    let payload =
        keys::open_agent_key(s(&ak["agentKey"]), "agent-1", s(&ak["id"]), &ak_sealed).unwrap();
    assert_eq!(from_base64(&payload.master_key).unwrap(), mk);
    assert_eq!(payload.owner.email.as_deref(), Some("ann@example.com"));
    for (agent, id) in [("agent-2", s(&ak["id"])), ("agent-1", "other-id")] {
        assert_eq!(
            keys::open_agent_key(s(&ak["agentKey"]), agent, id, &ak_sealed),
            Err(KeyError::WrongApiKey)
        );
    }
    assert_eq!(
        keys::open_api_key_name(&mk, s(&ak["id"]), &ak_name).as_deref(),
        Some("cloud")
    );
}

#[test]
fn what_rust_seals_opens_again() {
    let rng = &mut Seeded(42);
    let mk = keys::generate_key(rng);
    assert_ne!(*mk, *keys::generate_key(rng));
    let recovery = keys::generate_recovery_key(rng).unwrap();
    let slot = keys::wrap_master_key(rng, mk.as_slice(), "pässwörd", FAST).unwrap();
    assert_eq!(slot.kdf, FAST);
    let blob = keys::key_blob(
        UnlockSlot::Passphrase(slot),
        keys::wrap_with_recovery_key(rng, mk.as_slice(), &recovery).unwrap(),
    );
    // The blob is JSON as TS writes it (PUT /api/keys).
    let json = serde_json::to_string(&blob).unwrap();
    assert!(json.starts_with(
        r#"{"v":2,"passphrase":{"kdf":{"alg":"argon2id13","opslimit":2,"memlimit":65536},"salt":"#
    ));
    assert_eq!(
        *keys::unwrap_master_key(rng, &blob, "pa\u{308}sswo\u{308}rd").unwrap(),
        *mk
    );
    assert_eq!(
        *keys::unwrap_with_recovery_key(&blob, &recovery.to_lowercase()).unwrap(),
        *mk
    );

    let login = keys::derive_login_keys("a@b.c", "pw", &FAST).unwrap();
    let slot =
        keys::wrap_with_login_key(rng, mk.as_slice(), login.wrap_key.as_slice(), &FAST).unwrap();
    assert_eq!(slot.kdf, Some(FAST));
    assert_eq!(keys::login_slot_kdf(&slot), FAST);
    assert_eq!(
        legacy_labels::login_slot_params(&slot).labels,
        LoginLabels::Ensydo
    );
    let on_login_kdf = keys::wrap_with_login_key(
        rng,
        mk.as_slice(),
        login.wrap_key.as_slice(),
        &keys::LOGIN_KDF,
    )
    .unwrap();
    assert_eq!(on_login_kdf.kdf, None);
    let blob = keys::key_blob(UnlockSlot::Login(slot), blob.recovery);
    assert_eq!(
        *keys::unwrap_with_login_key(&blob, login.wrap_key.as_slice(), None).unwrap(),
        *mk
    );

    let prf = bytes(32, 3);
    let slot = keys::wrap_with_passkey(rng, mk.as_slice(), &prf, "cred").unwrap();
    assert_eq!(
        *keys::unwrap_with_passkey(&slot, &prf, "cred", None).unwrap(),
        *mk
    );

    let payload = keys::AgentPairingPayload {
        v: ensydo_types::js::Num,
        agent_id: "agent-9".into(),
        master_key: ensydo_kernel::encoding::to_base64(mk.as_slice()),
        name: "n".into(),
        owner: keys::AgentOwner {
            id: "u".into(),
            email: Some("e@x".into()),
            public_key: "cHVi".into(),
            kem_public_key: None,
        },
    };
    let pairing = keys::new_agent_pairing(rng, &payload).unwrap();
    assert_eq!(pairing.code.len(), 43);
    assert_eq!(
        keys::open_agent_pairing(&pairing.code, "agent-9", &pairing.sealed).unwrap(),
        payload
    );

    let api = keys::new_api_key(rng, "user", mk.as_slice(), "name").unwrap();
    assert!(api.api_key.starts_with("ensydo_key_"));
    assert_eq!(
        *keys::open_api_key(&api.api_key, "user", &api.id, &api.sealed).unwrap(),
        *mk
    );
    assert_eq!(
        keys::open_api_key_name(mk.as_slice(), &api.id, &api.name).as_deref(),
        Some("name")
    );

    let ak = keys::new_agent_key(rng, &payload, "cloud").unwrap();
    assert!(ak.agent_key.starts_with("ensydo_agent_"));
    assert_eq!(keys::agent_key_auth(&ak.agent_key).unwrap(), ak.auth);
    assert_eq!(
        keys::open_agent_key(&ak.agent_key, "agent-9", &ak.id, &ak.sealed).unwrap(),
        payload
    );
    assert_eq!(
        keys::open_api_key_name(mk.as_slice(), &ak.id, &ak.name).as_deref(),
        Some("cloud")
    );

    let sealed = keys::seal_key(rng, &bytes(32, 1), mk.as_slice(), "ctx").unwrap();
    assert_eq!(
        keys::open_key(&bytes(32, 1), &sealed, "ctx").map(|k| k.to_vec()),
        Some(mk.to_vec())
    );
}

#[test]
fn steps_argon2_down_as_ts() {
    let fallbacks = keys::kdf_fallbacks(keys::DEFAULT_KDF);
    let shown: Vec<(u32, u64)> = fallbacks
        .iter()
        .map(|k| (k.opslimit, k.memlimit / MIB))
        .collect();
    assert_eq!(shown, [(3, 256), (6, 128), (12, 64)]);
    let tiny = KdfParams {
        memlimit: MIB,
        ..keys::DEFAULT_KDF
    };
    assert_eq!(keys::kdf_fallbacks(tiny), [tiny]);
    assert!(keys::strong_enough(
        &KdfParams {
            opslimit: 12,
            memlimit: 64 * MIB,
            ..keys::DEFAULT_KDF
        },
        &keys::DEFAULT_KDF
    ));
    assert!(!keys::strong_enough(
        &KdfParams {
            opslimit: 100,
            memlimit: 32 * MIB,
            ..keys::DEFAULT_KDF
        },
        &keys::DEFAULT_KDF
    ));
    assert!(!keys::strong_enough(&keys::LOGIN_KDF, &keys::DEFAULT_KDF));
    assert!(keys::acceptable_login_kdf(&keys::LOGIN_KDF));
    assert!(keys::acceptable_login_kdf(&keys::DEFAULT_KDF));
    assert!(!keys::acceptable_login_kdf(&KdfParams {
        opslimit: 2,
        ..keys::LOGIN_KDF
    }));
    assert!(!keys::acceptable_login_kdf(&KdfParams {
        opslimit: 65,
        memlimit: 1024 * MIB,
        ..keys::LOGIN_KDF
    }));
    let answer = serde_json::json!({ "kdf": { "alg": "argon2id13", "opslimit": 3, "memlimit": 268_435_456 }, "labels": 2 });
    assert_eq!(
        keys::checked_login_params(&answer).unwrap().kdf,
        keys::DEFAULT_KDF
    );
    let cheap = serde_json::json!({ "kdf": { "alg": "argon2id13", "opslimit": 1, "memlimit": 8192 }, "labels": 2 });
    assert_eq!(keys::checked_login_params(&cheap), None);
    assert_eq!(
        keys::checked_login_params(&serde_json::json!({ "labels": 3 })),
        None
    );
    assert_eq!(keys::PARAMS_BEFORE.kdf, keys::LOGIN_KDF);
}

#[test]
fn errors_name_their_ts_class() {
    assert_eq!(KeyError::WrongPassphrase.ts_name(), "WrongPassphraseError");
    assert_eq!(
        KeyError::MalformedRecoveryKey.ts_name(),
        "WrongRecoveryKeyError"
    );
    assert_eq!(
        KeyError::WrongRecoveryKey.to_string(),
        "That recovery key doesn't match this account"
    );
    assert_eq!(KeyError::KdfMemory.ts_name(), "KdfMemoryError");
    assert_eq!(to_hex(&[0xab, 1]), "ab01");
}

#[test]
fn refuses_what_libsodium_refuses() {
    // A key over 64 bytes is "invalid usage" in libsodium (blake2 alone would assert at 65–128).
    for len in [65, 128, 129] {
        let key = vec![1u8; len];
        assert_eq!(
            sodium::generichash16(&[b"abc"], Some(&key)),
            Err(sodium::SodiumError::InvalidUsage)
        );
        assert!(record_ids::member(&key, "u").is_err());
    }
    assert!(sodium::generichash16(&[b"abc"], Some(&[1u8; 64])).is_ok());
}

#[test]
fn refuses_kdf_parameters_outside_the_schema() {
    let salt = [0u8; 16];
    for (opslimit, memlimit) in [(0, 64 * 1024), (65, 64 * 1024), (2, 4096), (2, 2048 * MIB)] {
        let params = KdfParams {
            alg: KdfAlg::Argon2id13,
            opslimit,
            memlimit,
        };
        assert_eq!(
            keys::derive_kek("pw", &salt, &params).err(),
            Some(KeyError::KdfMemory),
            "{opslimit} {memlimit}"
        );
    }
    assert!(keys::derive_kek("pw", &[0u8; 15], &FAST).is_err());
}

#[test]
fn never_prints_keys() {
    let mk = [7u8; 32];
    let identity = keys::derive_identity(&mk).unwrap();
    assert_eq!(format!("{identity:?}"), "Identity { .. }");
    let login = keys::derive_login_keys("a@b", "pw", &FAST).unwrap();
    assert_eq!(format!("{login:?}"), "LoginKeyPair { .. }");
}

/// Everything that is noted about a list, a person or a task has a record of its own: were two
/// IDs the same, the one written last would silently take the other's place.
#[test]
fn no_two_records_of_a_user_share_an_id() {
    type Id = fn(&[u8], &str) -> Result<String, KeyError>;
    let kinds: &[(&str, Id)] = &[
        ("agent", record_ids::agent),
        ("key", |k, x| record_ids::key(k, x, 1)),
        ("key version", |k, x| record_ids::key(k, x, 2)),
        ("profile key", record_ids::profile_key),
        ("contact", record_ids::contact),
        ("read", record_ids::read),
        ("follow", record_ids::follow),
        ("notify", record_ids::notify),
        ("layout", record_ids::list_layout),
        ("seen", |k, x| record_ids::seen(k, x, None)),
        ("seen epoch", |k, x| record_ids::seen(k, x, Some("e"))),
        ("looked", |k, x| record_ids::looked(k, x, None)),
        ("reminder seen", record_ids::reminder_seen),
        ("device", record_ids::device),
        ("log of a habit", |k, x| {
            record_ids::habit_log(k, x, "u", 2026)
        }),
        ("log of a person", |k, x| {
            record_ids::habit_log(k, "h", x, 2026)
        }),
        ("log of a year", |k, x| {
            record_ids::habit_log(k, x, "u", 2027)
        }),
        ("habit prefs", record_ids::habit_prefs),
        ("owner", record_ids::owner),
        ("invited to", |k, x| record_ids::invited(k, x, "e")),
        ("invited whom", |k, x| record_ids::invited(k, "l", x)),
        ("expected to", |k, x| record_ids::expected(k, x, "f")),
        ("expected from", |k, x| record_ids::expected(k, "l", x)),
        ("times list", |k, x| {
            record_ids::invite_times(k, x, "u", "p", 0)
        }),
        ("times user", |k, x| {
            record_ids::invite_times(k, "l", x, "p", 0)
        }),
        ("times key", |k, x| {
            record_ids::invite_times(k, "l", "u", x, 0)
        }),
        ("times epoch", |k, x| {
            record_ids::invite_times(k, x, "u", "p", 1)
        }),
        ("view link", record_ids::view_link),
        ("member", record_ids::member),
        ("folded area", record_ids::folded_area),
        ("personal area", record_ids::personal_area),
        ("restored list", record_ids::restored_list),
        ("revived", record_ids::revived),
        ("placement", record_ids::placement),
        ("moved", |_, x| keys::moved_record_id(x, "u")),
        ("moved under", |_, x| keys::moved_record_id("r", x)),
        ("revived in a list", |_, x| keys::revived_id(x, "s")),
        ("revived in lists", |_, x| keys::revived_id("r", x)),
        ("occurrence", |_, x| keys::occurrence_record_id(x, "d", "t")),
        ("occurrence day", |_, x| {
            keys::occurrence_record_id("i", x, "t")
        }),
    ];
    let key = bytes(32, 0);
    let mut ids = std::collections::BTreeMap::new();
    for (kind, id) in kinds {
        for about in ["one", "two"] {
            let made = id(&key, about).unwrap();
            // The same on each of the user's devices.
            assert_eq!(id(&key, about).unwrap(), made, "{kind}");
            if let Some(other) = ids.insert(made, (kind, about)) {
                panic!("{kind} {about} takes the place of {other:?}");
            }
        }
    }
}
