//! account.rs against what account.ts sealed and set up (`fixtures/account.fixture.json`, written
//! by `packages/kernel/test/rust-account-fixtures.test.ts`), from the same counter for random bytes.
#![cfg(test)]

use core::cell::RefCell;
use core::pin::pin;
use core::task::{Context, Poll, Waker};
use std::collections::BTreeMap;

use ensydo_kernel::account::{
    AccountApi, LoginWrapKeys, Meta, SharesResponse, bind_device, is_bound, open_password_keys,
    unbind_device, unlock_from_session, unlock_on_device,
};
use ensydo_kernel::encoding::{from_base64, to_base64};
use ensydo_kernel::random::Random;
use ensydo_kernel::repo::Result;
use ensydo_kernel::sync::engine::EngineError;
use ensydo_types::keys::{KdfParams, KeyBlob, KeysResponse};
use serde_json::Value;

fn fixtures() -> Value {
    serde_json::from_str(include_str!("../fixtures/account.fixture.json")).unwrap()
}

/// 1, 2, 3, … as bytes (wrapping), across calls: the fixture's random bytes.
struct Counter(u8);
impl Random for Counter {
    fn fill(&mut self, dest: &mut [u8]) {
        for b in dest {
            self.0 = self.0.wrapping_add(1);
            *b = self.0;
        }
    }
}

/// Runs a future that never waits on anything outside it.
fn block_on<F: Future>(f: F) -> F::Output {
    let mut f = pin!(f);
    let mut cx = Context::from_waker(Waker::noop());
    loop {
        if let Poll::Ready(v) = f.as_mut().poll(&mut cx) {
            return v;
        }
    }
}

#[derive(Default)]
struct MemoryMeta(RefCell<BTreeMap<String, String>>);
impl Meta for MemoryMeta {
    async fn get_meta(&self, key: &str) -> Result<Option<String>> {
        Ok(self.0.borrow().get(key).cloned())
    }
    async fn set_meta(&self, key: &str, value: &str) -> Result<()> {
        self.0.borrow_mut().insert(key.into(), value.into());
        Ok(())
    }
}

/// The server's side, in memory: what it was given.
#[derive(Default)]
struct FakeApi {
    keys: RefCell<Option<KeysResponse>>,
    put: RefCell<Vec<KeyBlob>>,
    session_key: RefCell<Option<String>>,
}
impl AccountApi for FakeApi {
    async fn get_keys(&self) -> Result<Option<KeysResponse>> {
        Ok(self.keys.borrow().clone())
    }
    async fn put_keys(&self, blob: &KeyBlob, rev: u64) -> Result<Option<u64>> {
        if self.keys.borrow().as_ref().map_or(0, |k| k.rev) != rev {
            return Ok(None);
        }
        self.put.borrow_mut().push(blob.clone());
        *self.keys.borrow_mut() = Some(KeysResponse {
            blob: blob.clone(),
            rev: rev + 1,
        });
        Ok(Some(rev + 1))
    }
    async fn get_session_key(&self) -> Result<Option<String>> {
        Ok(self.session_key.borrow().clone())
    }
    async fn put_session_key(&self, key: &str) -> Result<()> {
        *self.session_key.borrow_mut() = Some(key.into());
        Ok(())
    }
    async fn put_identity(&self, _: &str, _: &str) -> Result<()> {
        Ok(())
    }
    async fn get_shares(&self) -> Result<SharesResponse> {
        Ok(SharesResponse::default())
    }
    async fn accept_share(&self, _: &str) -> Result<bool> {
        Ok(true)
    }
    async fn decline_share(&self, _: &str) -> Result<()> {
        Ok(())
    }
    fn warn(&self, _: &str) {}
}

/// No session key given: the API is asked.
fn none() -> Option<core::future::Ready<Result<Option<String>>>> {
    None
}

fn text<'v>(v: &'v Value, path: &[&str]) -> &'v str {
    path.iter().fold(v, |v, k| &v[*k]).as_str().unwrap()
}

#[test]
fn seals_the_device_binding_and_sets_up_keys_as_ts() {
    let f = fixtures();
    let user = text(&f, &["user"]);
    let master_key = from_base64(text(&f, &["masterKey"])).unwrap();
    let mut rng = Counter(0);

    // bindDevice: the same session key sent, sealed key and device copy kept.
    let meta = MemoryMeta::default();
    let api = FakeApi::default();
    block_on(bind_device(&mut rng, &meta, &api, user, &master_key)).unwrap();
    let kept = meta.0.borrow().clone();
    assert_eq!(
        api.session_key.borrow().as_deref(),
        Some(text(&f, &["bind", "sessionKey"]))
    );
    assert_eq!(
        kept["sealedMasterKey"],
        text(&f, &["bind", "sealedMasterKey"])
    );
    assert_eq!(
        kept["sessionKeyCopy"],
        text(&f, &["bind", "sessionKeyCopy"])
    );

    // The old seal came from the counter in TS: its 24 nonce bytes are skipped here.
    rng.fill(&mut [0; 24]);
    let legacy = MemoryMeta::default();
    block_on(legacy.set_meta("sealedMasterKey", text(&f, &["reseal", "old"]))).unwrap();
    block_on(legacy.set_meta("sessionKeyCopy", text(&f, &["localKey"]))).unwrap();
    let opened = block_on(unlock_on_device(&mut rng, &legacy, user))
        .unwrap()
        .unwrap();
    assert_eq!(to_base64(&opened), text(&f, &["reseal", "opened"]));
    assert_eq!(
        legacy.0.borrow()["sealedMasterKey"],
        text(&f, &["reseal", "sealedMasterKey"])
    );

    // openPasswordKeys on first use: the same blob, master key and recovery key.
    let api = FakeApi::default();
    let wrap_key = from_base64(text(&f, &["wrapKey"])).unwrap();
    let kdf: KdfParams = serde_json::from_value(f["firstUse"]["kdf"].clone()).unwrap();
    let keys = LoginWrapKeys {
        wrap_key: &wrap_key,
        kdf: &kdf,
        old_wrap_key: None,
    };
    let opened = block_on(open_password_keys(&mut rng, &api, &keys)).unwrap();
    let blob = serde_json::to_string(&api.put.borrow()[0]).unwrap();
    assert_eq!(blob, text(&f, &["firstUse", "blob"]));
    assert_eq!(
        to_base64(&opened.master_key),
        text(&f, &["firstUse", "masterKey"])
    );
    assert_eq!(
        opened.recovery_key.as_deref().map(String::as_str),
        Some(text(&f, &["firstUse", "recoveryKey"]))
    );
}

#[test]
fn unlocks_with_the_session_and_drops_the_binding_when_it_ends() {
    let mut rng = Counter(0);
    let meta = MemoryMeta::default();
    let api = FakeApi::default();
    let mk = [7u8; 32];
    assert!(
        block_on(unlock_from_session(&mut rng, &meta, &api, "u1", none()))
            .unwrap()
            .is_none()
    );
    block_on(bind_device(&mut rng, &meta, &api, "u1", &mk)).unwrap();
    assert!(block_on(is_bound(&meta)).unwrap());
    let opened = block_on(unlock_from_session(&mut rng, &meta, &api, "u1", none())).unwrap();
    assert_eq!(opened.as_deref().map(Vec::as_slice), Some(&mk[..]));
    // The session's key given already: not asked again.
    let given = Some(core::future::ready(Ok(api.session_key.borrow().clone())));
    *api.session_key.borrow_mut() = None;
    let opened = block_on(unlock_from_session(&mut rng, &meta, &api, "u1", given)).unwrap();
    assert_eq!(opened.as_deref().map(Vec::as_slice), Some(&mk[..]));
    // Another user's context opens nothing, and drops the binding.
    let other = block_on(unlock_on_device(&mut rng, &meta, "u2")).unwrap();
    assert!(other.is_none());
    assert!(
        block_on(unlock_from_session(&mut rng, &meta, &api, "u1", none()))
            .unwrap()
            .is_none()
    );
    assert_eq!(meta.0.borrow()["sealedMasterKey"], "");
    assert_eq!(meta.0.borrow()["sessionKeyCopy"], "");
    block_on(unbind_device(&meta)).unwrap();
    assert!(!block_on(is_bound(&meta)).unwrap());
}

/// A device's meta that fails on its `n`th write.
struct Cut(MemoryMeta, core::cell::Cell<u32>);

impl Meta for Cut {
    async fn get_meta(&self, key: &str) -> Result<Option<String>> {
        self.0.get_meta(key).await
    }
    async fn set_meta(&self, key: &str, value: &str) -> Result<()> {
        self.1.set(self.1.get() - 1);
        if self.1.get() == 0 {
            return Err(EngineError::Locked);
        }
        self.0.set_meta(key, value).await
    }
}

/// Cut short at any write, a binding again never leaves a copy beside a key it doesn't open.
#[test]
fn a_binding_cut_short_leaves_no_copy_of_another_key() {
    let (mut rng, api) = (Counter(0), FakeApi::default());
    for n in 1..=3 {
        let meta = MemoryMeta::default();
        block_on(bind_device(&mut rng, &meta, &api, "u1", &[7; 32])).unwrap();
        let cut = Cut(meta, core::cell::Cell::new(n));
        assert!(block_on(bind_device(&mut rng, &cut, &api, "u1", &[7; 32])).is_err());
        let kept = cut.0.0.borrow().clone();
        assert!(
            kept["sessionKeyCopy"].is_empty()
                || block_on(unlock_on_device(&mut rng, &cut.0, "u1"))
                    .unwrap()
                    .is_some(),
            "write {n}"
        );
    }
}
