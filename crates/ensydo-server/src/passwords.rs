//! Login passwords, hashed with argon2id. The hashes are PHC
//! strings with node-argon2's defaults, so hashes made by earlier releases verify here, and stronger parameters later still verify old hashes.

use argon2::password_hash::{PasswordHasher as _, PasswordVerifier as _};
use argon2::{Algorithm, Argon2, Params, Version};
use std::collections::BTreeMap;
use std::sync::atomic::AtomicUsize;
use std::sync::atomic::Ordering::SeqCst;
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use tokio::sync::{OnceCell, Semaphore};

use crate::error::ApiError;
use crate::limits::{PgCounter, wide_max};
use crate::net::wide_key;

/// The shortest login password: `MIN_PASSWORD_LENGTH`.
pub const MIN_PASSWORD_LENGTH: usize = 8;

/// node-argon2 0.45's defaults: 64 MiB, 3 passes, 4 lanes, a 32-byte hash.
fn argon2() -> Result<Argon2<'static>, ApiError> {
    let params = Params::new(65536, 3, 4, Some(32))
        .map_err(|err| ApiError::Internal(format!("argon2 params: {err}")))?;
    Ok(Argon2::new(Algorithm::Argon2id, Version::V0x13, params))
}

fn hash_now(password: &[u8]) -> Result<String, ApiError> {
    let salt = crate::random::bytes::<16>();
    let hash = argon2()?
        .hash_password_with_salt(password, &salt)
        .map_err(refused)?;
    Ok(hash.to_string())
}

fn refused(err: impl std::fmt::Display) -> ApiError {
    ApiError::Internal(format!("argon2: {err}"))
}

async fn blocking<T: Send + 'static>(
    job: impl FnOnce() -> T + Send + 'static,
) -> Result<T, ApiError> {
    tokio::task::spawn_blocking(job)
        .await
        .map_err(|err| ApiError::Internal(format!("argon2 task: {err}")))
}

/// A password's argon2id hash (a PHC string): `hashPassword`.
///
/// # Errors
/// The hashing can't run.
pub async fn hash_password(password: &str) -> Result<String, ApiError> {
    let password = password.as_bytes().to_vec();
    blocking(move || hash_now(&password)).await?
}

fn verify_now(password: &[u8], hash: &str) -> bool {
    // The hash carries its own parameters; `default()`'s are not used.
    Argon2::default().verify_password(password, hash).is_ok()
}

/// Whether `password` is the one `hash` is of; false for anything that goes wrong, a string that
/// isn't a hash too: `verifyPassword`.
pub async fn verify_password(password: &str, hash: &str) -> bool {
    let (password, hash) = (password.as_bytes().to_vec(), hash.to_owned());
    blocking(move || verify_now(&password, &hash))
        .await
        .unwrap_or(false)
}

/// What [`verify_login`] found.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LoginCheck {
    /// `password` matched.
    Ok,
    /// Only `old` matched: the caller stores `password`'s hash from now on (`upgrade_hash`).
    Old,
    /// Neither did.
    Wrong,
}

/// Checks what a client sent for a login password: `password`, or for a hash made with todo's
/// labels, `old`, the same password's authKey from todo's: `verifyLogin`.
pub async fn verify_login(hash: &str, password: &str, old: Option<&str>) -> LoginCheck {
    if verify_password(password, hash).await {
        return LoginCheck::Ok;
    }
    match old {
        Some(old) if verify_password(old, hash).await => LoginCheck::Old,
        _ => LoginCheck::Wrong,
    }
}

static DUMMY: OnceCell<String> = OnceCell::const_new();

/// Hashed when the email is unknown, so a wrong email takes as long as a wrong password. Made
/// once: `dummyHash`.
///
/// # Errors
/// The hashing can't run.
pub async fn dummy_hash() -> Result<&'static str, ApiError> {
    DUMMY
        .get_or_try_init(|| async {
            let random: String = crate::random::bytes::<16>()
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect();
            hash_password(&random).await
        })
        .await
        .map(String::as_str)
}

/// At most `running` argon2 jobs at once and `waiting` more in line; beyond that `run` answers
/// `None` (the route says 429): `Slots`. Each job takes 64 MiB and a thread.
///
/// A request can go away mid-wait (its client disconnects, and the handler's future is
/// dropped): its place in line is given back on drop, and a job that has started keeps its slot
/// until its thread is done, so the bound holds for the threads, not just the requests.
#[derive(Debug)]
pub struct Slots {
    permits: Semaphore,
    line: AtomicUsize,
    waiting: usize,
}

/// A place in [`Slots`]' line, given back when dropped.
struct InLine<'a>(&'a AtomicUsize);

impl Drop for InLine<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, SeqCst);
    }
}

impl Slots {
    /// `running` at once, `waiting` in line.
    #[must_use]
    pub const fn new(running: usize, waiting: usize) -> Self {
        Self {
            permits: Semaphore::const_new(running),
            line: AtomicUsize::new(0),
            waiting,
        }
    }

    /// `job` on a blocking thread, in a slot it holds until it returns; `None` when the line is
    /// full: `run`.
    ///
    /// # Errors
    /// The job's thread failed (it panicked).
    pub async fn run<T: Send + 'static>(
        &'static self,
        job: impl FnOnce() -> T + Send + 'static,
    ) -> Option<Result<T, ApiError>> {
        // Free slot: go. Otherwise join the line, if there's room in it.
        let permit = if let Ok(permit) = self.permits.try_acquire() {
            permit
        } else {
            let place = InLine(&self.line);
            if self.line.fetch_add(1, SeqCst) >= self.waiting {
                return None;
            }
            let got = self.permits.acquire().await;
            drop(place);
            got.ok()?
        };
        Some(
            blocking(move || {
                let out = job();
                drop(permit);
                out
            })
            .await,
        )
    }
}

/// [`hash_now`] in one of `slots`: `None` when they're all taken and the line is full.
pub async fn hash_in(slots: &'static Slots, password: &str) -> Option<Result<String, ApiError>> {
    let password = password.as_bytes().to_vec();
    slots
        .run(move || hash_now(&password))
        .await
        .map(|out| out.and_then(|hashed| hashed))
}

/// [`verify_login`] in one of `slots`, both of its checks in the one slot: `None` when they're
/// all taken and the line is full.
pub async fn verify_login_in(
    slots: &'static Slots,
    hash: &str,
    password: &str,
    old: Option<&str>,
) -> Option<Result<LoginCheck, ApiError>> {
    let (hash, password) = (hash.to_owned(), password.as_bytes().to_vec());
    let old = old.map(|old| old.as_bytes().to_vec());
    slots
        .run(move || {
            if verify_now(&password, &hash) {
                LoginCheck::Ok
            } else if old.is_some_and(|old| verify_now(&old, &hash)) {
                LoginCheck::Old
            } else {
                LoginCheck::Wrong
            }
        })
        .await
}

/// For every argon2 hash or verification a request can start: `argon2Slots`.
pub static ARGON2_SLOTS: Slots = Slots::new(2, 16);

/// Password sign-ins one address may have on their way at once, a third of [`ARGON2_SLOTS`]'
/// places: many from one place leave room for everyone else's.
pub static LOGINS_PER_ADDRESS: Places = Places::new(6);
/// How long a sign-in waits for one of its address's places.
pub const LOGIN_PLACE_WAIT: Duration = Duration::from_secs(10);

/// At most `max` places at once for each key; an IPv6 client's /48 counts as one (`wide_key`).
#[derive(Debug)]
pub struct Places {
    max: usize,
    taken: Mutex<BTreeMap<String, usize>>,
}

/// A place in [`Places`], given back when dropped.
#[derive(Debug)]
pub struct Place {
    places: &'static Places,
    key: String,
}

impl Places {
    /// `max` for each key.
    #[must_use]
    pub const fn new(max: usize) -> Self {
        Self {
            max,
            taken: Mutex::new(BTreeMap::new()),
        }
    }

    /// A place for `key`, waiting up to `wait` for one of its own to come free: a class signing
    /// in together takes turns.
    pub async fn wait(&'static self, key: &str, wait: Duration) -> Option<Place> {
        tokio::time::timeout(wait, async {
            loop {
                if let Some(place) = self.take(key) {
                    return place;
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        })
        .await
        .ok()
    }

    /// A place for `key`; `None` when it has all of its own.
    pub fn take(&'static self, key: &str) -> Option<Place> {
        let key = wide_key(key).unwrap_or_else(|| key.to_owned());
        let mut taken = self.taken.lock().unwrap_or_else(PoisonError::into_inner);
        let count = taken.entry(key.clone()).or_default();
        if *count >= self.max {
            return None;
        }
        *count += 1;
        drop(taken);
        Some(Place { places: self, key })
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        let mut taken = self
            .places
            .taken
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if let Some(count) = taken.get_mut(&self.key) {
            *count -= 1;
            if *count == 0 {
                taken.remove(&self.key);
            }
        }
    }
}

/// Failed attempts per key (an email, an address), in a [`PgCounter`] all instances share. After
/// `max` within `window_ms`, attempts are refused until the window has passed: `LoginThrottle`.
#[derive(Debug, Clone)]
pub struct LoginThrottle {
    counter: PgCounter,
    name: String,
    max: i32,
    window_ms: i64,
}

impl LoginThrottle {
    /// `new LoginThrottle(counter, name)`: 10 attempts per 15 minutes.
    #[must_use]
    pub fn new(counter: PgCounter, name: &str) -> Self {
        Self::with(counter, name, 10, 15 * 60_000)
    }

    /// With another limit.
    #[must_use]
    pub fn with(counter: PgCounter, name: &str, max: i32, window_ms: i64) -> Self {
        Self {
            counter,
            name: name.to_owned(),
            max,
            window_ms,
        }
    }

    fn key(&self, key: &str) -> String {
        format!("{}:{key}", self.name)
    }

    /// An IPv6 client's /48 too (`wide_key`), at `WIDE_FACTOR` times the limit.
    fn wide(&self, key: &str) -> Option<String> {
        wide_key(key).map(|wide| self.key(&wide))
    }

    /// Whether `key` has used up its attempts: `blocked`.
    ///
    /// # Errors
    /// The database fails.
    pub async fn blocked(&self, key: &str) -> Result<bool, ApiError> {
        if self.counter.get(&self.key(key), self.window_ms).await? >= self.max {
            return Ok(true);
        }
        match self.wide(key) {
            Some(wide) => Ok(self.counter.get(&wide, self.window_ms).await? >= wide_max(self.max)),
            None => Ok(false),
        }
    }

    /// Counts an attempt; false (and not counted) when it's blocked: `take`.
    ///
    /// # Errors
    /// The database fails.
    pub async fn take(&self, key: &str) -> Result<bool, ApiError> {
        if self.counter.add(&self.key(key), self.window_ms, 1).await? > self.max {
            self.counter.sub(&self.key(key), 1).await?;
            return Ok(false);
        }
        if let Some(wide) = self.wide(key)
            && self.counter.add(&wide, self.window_ms, 1).await? > wide_max(self.max)
        {
            self.counter.sub(&wide, 1).await?;
            self.counter.sub(&self.key(key), 1).await?;
            return Ok(false);
        }
        Ok(true)
    }

    /// Gives an attempt back, when it succeeded: `refund`.
    ///
    /// # Errors
    /// The database fails.
    pub async fn refund(&self, key: &str) -> Result<(), ApiError> {
        self.counter.sub(&self.key(key), 1).await?;
        if let Some(wide) = self.wide(key) {
            self.counter.sub(&wide, 1).await?;
        }
        Ok(())
    }

    /// Counts a failed attempt without checking: `fail`.
    ///
    /// # Errors
    /// The database fails.
    pub async fn fail(&self, key: &str) -> Result<(), ApiError> {
        self.counter.add(&self.key(key), self.window_ms, 1).await?;
        if let Some(wide) = self.wide(key) {
            self.counter.add(&wide, self.window_ms, 1).await?;
        }
        Ok(())
    }

    /// Starts the key's count over; not its /48's, which one success shouldn't reset: `succeed`.
    ///
    /// # Errors
    /// The database fails.
    pub async fn succeed(&self, key: &str) -> Result<(), ApiError> {
        self.counter.reset(&self.key(key)).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `fixtures/argon2-node.json`: a hash made by Node, and the password it is of.
    #[derive(serde::Deserialize)]
    struct NodeVector {
        password: String,
        other: String,
        hash: String,
    }

    fn node() -> NodeVector {
        serde_json::from_str(include_str!("../fixtures/argon2-node.json")).unwrap()
    }

    #[tokio::test]
    async fn verifies_a_hash_made_in_node() {
        let NodeVector {
            password,
            other,
            hash,
        } = node();
        assert!(verify_password(&password, &hash).await);
        assert!(!verify_password(&other, &hash).await);
        assert!(!verify_password(&password, &other).await);
        assert_eq!(
            verify_login(&hash, &other, Some(&password)).await,
            LoginCheck::Old
        );
        assert_eq!(
            verify_login(&hash, &password, Some(&other)).await,
            LoginCheck::Ok
        );
        for old in [None, Some(other.as_str())] {
            assert_eq!(verify_login(&hash, &other, old).await, LoginCheck::Wrong);
        }
    }

    #[tokio::test]
    async fn hashes_as_node_does() {
        let NodeVector { password, .. } = node();
        let hash = hash_password(&password).await.unwrap();
        let node_params = node().hash.rsplitn(3, '$').last().unwrap().to_owned();
        assert!(hash.starts_with(&node_params), "{hash} vs {node_params}");
        // 16-byte salt and 32-byte hash, unpadded base64: 22 and 43 characters.
        let parts: Vec<&str> = hash.split('$').collect();
        assert_eq!(parts.get(4).map(|s| s.len()), Some(22));
        assert_eq!(parts.get(5).map(|s| s.len()), Some(43));
        assert!(verify_password(&password, &hash).await);
        assert_ne!(hash, hash_password(&password).await.unwrap());
        let dummy = dummy_hash().await.unwrap();
        assert!(dummy.starts_with("$argon2id$"));
        assert_eq!(dummy, dummy_hash().await.unwrap());
    }

    /// A job that runs until `release` is sent to (or dropped).
    fn held() -> (
        std::sync::mpsc::Sender<()>,
        impl FnOnce() -> u8 + Send + 'static,
    ) {
        let (release, wait) = std::sync::mpsc::channel::<()>();
        (release, move || {
            let _ = wait.recv();
            1
        })
    }

    fn leaked(running: usize, waiting: usize) -> &'static Slots {
        Box::leak(Box::new(Slots::new(running, waiting)))
    }

    #[tokio::test]
    async fn slots_refuse_when_the_line_is_full() {
        let slots = leaked(1, 1);
        let (release, job) = held();
        let first = tokio::spawn(slots.run(job));
        tokio::task::yield_now().await;
        let second = tokio::spawn(slots.run(|| 2));
        tokio::task::yield_now().await;
        // One running, one waiting: a third is turned away.
        assert!(slots.run(|| 3).await.is_none());
        release.send(()).unwrap();
        assert_eq!(first.await.unwrap().unwrap().unwrap(), 1);
        assert_eq!(second.await.unwrap().unwrap().unwrap(), 2);
        assert_eq!(slots.run(|| 4).await.unwrap().unwrap(), 4);
    }

    #[tokio::test]
    async fn a_request_that_goes_away_gives_its_place_back() {
        let slots = leaked(1, 1);
        let (release, job) = held();
        let first = tokio::spawn(slots.run(job));
        tokio::task::yield_now().await;
        // Waits in line, then its client disconnects.
        let gone = tokio::time::timeout(Duration::from_millis(20), slots.run(|| 2)).await;
        assert!(gone.is_err());
        // Its place is free again: the next one may wait.
        let next = tokio::spawn(slots.run(|| 3));
        tokio::task::yield_now().await;
        release.send(()).unwrap();
        assert_eq!(first.await.unwrap().unwrap().unwrap(), 1);
        assert_eq!(next.await.unwrap().unwrap().unwrap(), 3);
    }

    #[tokio::test]
    async fn a_started_job_keeps_its_slot_when_its_request_goes_away() {
        let slots = leaked(1, 0);
        let (release, job) = held();
        let first = tokio::spawn(slots.run(job));
        tokio::time::sleep(Duration::from_millis(20)).await;
        first.abort();
        assert!(first.await.unwrap_err().is_cancelled());
        // The argon2 thread still runs: its slot isn't free.
        assert!(slots.run(|| 2).await.is_none());
        release.send(()).unwrap();
        for _ in 0..100 {
            if let Some(out) = slots.run(|| 3).await {
                assert_eq!(out.unwrap(), 3);
                return;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("the slot never came back");
    }
}
