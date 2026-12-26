//! The way back into a store whose storage key is lost (`way_back`).
#![expect(
    clippy::unwrap_used,
    reason = "the helpers outside #[test] fns; a panic fails the test"
)]

use std::path::PathBuf;
use std::sync::atomic::{AtomicU8, Ordering};

use ensydo_kernel::account::open_binding;
use ensydo_kernel::encoding::to_base64;
use ensydo_kernel::keys::{generate_key, generate_recovery_key, seal_key, wrap_with_recovery_key};
use ensydo_kernel::local_crypto::LocalKey;
use ensydo_kernel::random::Random;
use ensydo_store_sqlite::SqliteStore;
use ensydo_store_sqlite::way_back::{Owner, WayBack, come_back};
use zeroize::Zeroizing;

/// Repeatable bytes that are no literal.
struct Xor(u64);
impl Random for Xor {
    fn fill(&mut self, dest: &mut [u8]) {
        for b in dest {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            *b = self.0.to_le_bytes()[0];
        }
    }
}

fn seed() -> Zeroizing<[u8; 32]> {
    static OPENS: AtomicU8 = AtomicU8::new(1);
    Zeroizing::new([OPENS.fetch_add(1, Ordering::Relaxed); 32])
}

struct Dir(PathBuf);
impl Dir {
    #[expect(
        clippy::disallowed_methods,
        reason = "the test's files, in a directory of its own"
    )]
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("ensydo-back-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
    fn file(&self) -> String {
        self.0.join("ensydo.db").to_str().unwrap().to_owned()
    }
}
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn stored(rng: &mut Xor) -> String {
    LocalKey::new_stored(rng).to_string()
}

fn open(path: &str, key: &str) -> SqliteStore {
    SqliteStore::open(path, LocalKey::from_stored(key).unwrap(), &seed()).unwrap()
}

/// What binds `master` to a device: `sealedMasterKey` and `sessionKeyCopy`.
fn binding(rng: &mut Xor, user: &str, master: &[u8]) -> (String, String) {
    let local = generate_key(rng);
    let sealed = seal_key(rng, local.as_slice(), master, &format!("device:{user}")).unwrap();
    (
        serde_json::to_string(&sealed).unwrap(),
        to_base64(local.as_slice()),
    )
}

fn bind(store: &SqliteStore, (sealed, copy): &(String, String)) {
    store.set_meta("sealedMasterKey", sealed).unwrap();
    store.set_meta("sessionKeyCopy", copy).unwrap();
}

fn owner(local: bool) -> Owner {
    Owner {
        user_id: "u1".into(),
        server: if local { "" } else { "https://a.example" }.into(),
        local,
    }
}

#[test]
fn an_accounts_store_comes_back_with_its_master_key_and_the_new_binding() {
    let (dir, mut rng) = (Dir::new("account"), Xor(7));
    let (path, key, master) = (dir.file(), stored(&mut rng), generate_key(&mut rng));
    let store = open(&path, &key);
    bind(&store, &binding(&mut rng, "u1", master.as_slice()));
    store.set_meta("clock", "as it was").unwrap();
    let text = store.way_back(&key, &owner(false), None).unwrap().unwrap();
    drop(store);
    assert!(!text.contains(&key));
    let kept = WayBack::parse(&text).unwrap();
    assert_eq!(kept.owner, owner(false));
    assert!(kept.has_key() && !kept.has_recovery());

    // The log-in brings the same master key, with a session of its own.
    let found = kept.storage_key(master.as_slice()).unwrap();
    assert_eq!(*found, key);
    let new = binding(&mut rng, "u1", master.as_slice());
    let opened = LocalKey::from_stored(&found).unwrap();
    assert!(come_back(&path, opened, &seed(), "u1", Some((&new.0, &new.1))).unwrap());
    let store = open(&path, &key);
    assert_eq!(
        store.get_meta("clock").unwrap().as_deref(),
        Some("as it was")
    );
    let (sealed, copy) = (
        store.get_meta("sealedMasterKey").unwrap().unwrap(),
        store.get_meta("sessionKeyCopy").unwrap().unwrap(),
    );
    assert_eq!((&sealed, &copy), (&new.0, &new.1));
    assert_eq!(
        open_binding(&sealed, &copy, "u1").unwrap().as_slice(),
        master.as_slice()
    );
}

#[test]
fn another_master_key_or_user_or_storage_key_opens_nothing_and_changes_nothing() {
    let (dir, mut rng) = (Dir::new("other"), Xor(11));
    let (path, key, master) = (dir.file(), stored(&mut rng), generate_key(&mut rng));
    let store = open(&path, &key);
    let old = binding(&mut rng, "u1", master.as_slice());
    bind(&store, &old);
    let text = store.way_back(&key, &owner(false), None).unwrap().unwrap();
    drop(store);
    let kept = WayBack::parse(&text).unwrap();
    assert!(
        kept.storage_key(generate_key(&mut rng).as_slice())
            .is_none()
    );
    // The same text said to be another user's: the seal names who it's for.
    let moved = WayBack::parse(&text.replace("\"u1\"", "\"u2\"")).unwrap();
    assert!(moved.storage_key(master.as_slice()).is_none());

    let new = binding(&mut rng, "u1", master.as_slice());
    let wrong = LocalKey::from_stored(&stored(&mut rng)).unwrap();
    assert!(!come_back(&path, wrong, &seed(), "u1", Some((&new.0, &new.1))).unwrap());
    let theirs = binding(&mut rng, "u2", master.as_slice());
    let right = LocalKey::from_stored(&key).unwrap();
    assert!(!come_back(&path, right, &seed(), "u1", Some((&theirs.0, &theirs.1))).unwrap());
    let store = open(&path, &key);
    assert_eq!(store.get_meta("sealedMasterKey").unwrap(), Some(old.0));
}

/// What lay beside the store was another account's: its storage key opens the store all the same.
#[test]
fn a_store_bound_to_somebody_else_never_becomes_the_log_ins() {
    let (dir, mut rng) = (Dir::new("bound"), Xor(13));
    let (path, key, master) = (dir.file(), stored(&mut rng), generate_key(&mut rng));
    let store = open(&path, &key);
    let other = generate_key(&mut rng);
    let theirs = binding(&mut rng, "u2", other.as_slice());
    bind(&store, &theirs);
    drop(store);
    let mine = binding(&mut rng, "u1", master.as_slice());
    let right = LocalKey::from_stored(&key).unwrap();
    assert!(!come_back(&path, right, &seed(), "u1", Some((&mine.0, &mine.1))).unwrap());
    let store = open(&path, &key);
    assert_eq!(store.get_meta("sealedMasterKey").unwrap(), Some(theirs.0));
}

#[test]
fn a_local_profile_comes_back_with_the_recovery_key_it_was_shown() {
    let (dir, mut rng) = (Dir::new("local"), Xor(13));
    let (path, key, master) = (dir.file(), stored(&mut rng), generate_key(&mut rng));
    let store = open(&path, &key);
    bind(&store, &binding(&mut rng, "u1", master.as_slice()));
    // Its recovery key was never shown: the owner is said, and nothing opens it.
    let before = store.way_back(&key, &owner(true), None).unwrap().unwrap();
    let kept = WayBack::parse(&before).unwrap();
    assert!(!kept.has_recovery() && kept.owner.local);

    let recovery = generate_recovery_key(&mut rng).unwrap();
    let slot = wrap_with_recovery_key(&mut rng, master.as_slice(), &recovery).unwrap();
    store
        .set_meta("localRecovery", &serde_json::to_string(&slot).unwrap())
        .unwrap();
    let text = store
        .way_back(&key, &owner(true), Some(&before))
        .unwrap()
        .unwrap();
    drop(store);
    let kept = WayBack::parse(&text).unwrap();
    let another = generate_recovery_key(&mut rng).unwrap();
    assert!(kept.master(&another).is_none());
    let opened = kept.master(&recovery).unwrap();
    let found = kept.storage_key(&opened).unwrap();
    let found = LocalKey::from_stored(&found).unwrap();
    assert!(come_back(&path, found, &seed(), "u1", None).unwrap());
}

#[test]
fn the_text_is_made_anew_only_when_something_it_says_changed() {
    let (dir, mut rng) = (Dir::new("fresh"), Xor(17));
    let (path, key, master) = (dir.file(), stored(&mut rng), generate_key(&mut rng));
    let store = open(&path, &key);
    // Locked, with nothing kept: whose it is, at least.
    let locked = store.way_back(&key, &owner(false), None).unwrap().unwrap();
    assert!(!WayBack::parse(&locked).unwrap().has_key());

    bind(&store, &binding(&mut rng, "u1", master.as_slice()));
    let text = store
        .way_back(&key, &owner(false), Some(&locked))
        .unwrap()
        .unwrap();
    assert_eq!(
        store.way_back(&key, &owner(false), Some(&text)).unwrap(),
        None
    );
    // Another server, a broken file, another storage key (the data move's), another master key.
    let there = Owner {
        server: "https://b.example".into(),
        ..owner(false)
    };
    let other = stored(&mut rng);
    assert!(store.way_back(&key, &there, Some(&text)).unwrap().is_some());
    assert!(
        store
            .way_back(&key, &owner(false), Some("{"))
            .unwrap()
            .is_some()
    );
    assert!(
        store
            .way_back(&other, &owner(false), Some(&text))
            .unwrap()
            .is_some()
    );
    let new = generate_key(&mut rng);
    bind(&store, &binding(&mut rng, "u1", new.as_slice()));
    let again = store
        .way_back(&key, &owner(false), Some(&text))
        .unwrap()
        .unwrap();
    assert_eq!(
        *WayBack::parse(&again)
            .unwrap()
            .storage_key(new.as_slice())
            .unwrap(),
        key
    );

    // The session was refused: what's kept still opens it, and stays.
    bind(&store, &(String::new(), String::new()));
    assert_eq!(
        store.way_back(&key, &owner(false), Some(&again)).unwrap(),
        None
    );
}
