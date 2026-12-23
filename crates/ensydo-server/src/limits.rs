//! Counters for rate limits that all instances share: the Postgres counter and the shared
//! limiter (the addresses and networks are in `net`), and the in-memory `RateLimiter` of the limits that only count
//! in one process.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use tokio::time::Instant;

use deadpool_postgres::Pool;
use tokio_postgres::GenericClient;

use crate::data_key::DataKey;
use crate::error::ApiError;
use crate::net::{WIDE_FACTOR, wide_key};

/// Deletes the counters whose window has ended for every limit (none is longer than a day): the
/// hourly job in jobs.rs. Returns how many went.
///
/// # Errors
/// The database fails.
pub async fn sweep_rate_limits(db: &impl GenericClient) -> Result<u64, ApiError> {
    Ok(db
        .execute(
            "delete from rate_limits where since < now() - interval '1 day'",
            &[],
        )
        .await?)
}

/// Counts per key in fixed windows that start with their first hit, in `rate_limits`, by the
/// HMAC of the key with the data key: `PgCounter`.
#[derive(Debug, Clone)]
pub struct PgCounter {
    pool: Pool,
    key: Arc<DataKey>,
}

impl PgCounter {
    /// A counter over the pool: `new PgCounter(sql)`.
    #[must_use]
    pub const fn new(pool: Pool, key: Arc<DataKey>) -> Self {
        Self { pool, key }
    }

    fn hash(&self, key: &str) -> Result<Vec<u8>, ApiError> {
        Ok(self.key.lookup("limit", key)?)
    }

    /// Adds `cost` (a new window if the last one has ended) and returns the new count: `add`.
    ///
    /// # Errors
    /// The database fails.
    pub async fn add(&self, key: &str, window_ms: i64, cost: i32) -> Result<i32, ApiError> {
        let db = self.pool.get().await?;
        let row = db
            .query_one(
                "insert into rate_limits as r (key, count, since) values ($1, $2, now())
                 on conflict (key) do update set
                   count = case when r.since < now() - $3::bigint * interval '1 millisecond'
                     then excluded.count else r.count + excluded.count end,
                   since = case when r.since < now() - $3::bigint * interval '1 millisecond'
                     then now() else r.since end
                 returning count",
                &[&self.hash(key)?, &cost, &window_ms],
            )
            .await?;
        Ok(row.try_get("count")?)
    }

    /// The count in the current window; 0 once it has ended: `get`.
    ///
    /// # Errors
    /// The database fails.
    pub async fn get(&self, key: &str, window_ms: i64) -> Result<i32, ApiError> {
        let db = self.pool.get().await?;
        let row = db
            .query_opt(
                "select count from rate_limits where key = $1
                   and since >= now() - $2::bigint * interval '1 millisecond'",
                &[&self.hash(key)?, &window_ms],
            )
            .await?;
        Ok(row.map(|r| r.try_get("count")).transpose()?.unwrap_or(0))
    }

    /// Gives `cost` back (not below 0): `sub`.
    ///
    /// # Errors
    /// The database fails.
    pub async fn sub(&self, key: &str, cost: i32) -> Result<(), ApiError> {
        let db = self.pool.get().await?;
        db.execute(
            "update rate_limits set count = greatest(count - $1, 0) where key = $2",
            &[&cost, &self.hash(key)?],
        )
        .await?;
        Ok(())
    }

    /// Starts the key's count over: `clear`.
    ///
    /// # Errors
    /// The database fails.
    pub async fn reset(&self, key: &str) -> Result<(), ApiError> {
        let db = self.pool.get().await?;
        db.execute(
            "delete from rate_limits where key = $1",
            &[&self.hash(key)?],
        )
        .await?;
        Ok(())
    }
}

/// Counts in a [`PgCounter`] (all instances); `name` keeps limits apart: `SharedLimiter`.
#[derive(Debug, Clone)]
pub struct SharedLimiter {
    counter: PgCounter,
    name: String,
    max: i32,
    window_ms: i64,
}

impl SharedLimiter {
    /// At most `max` per `window_ms` for each key under `name`.
    #[must_use]
    pub fn new(counter: PgCounter, name: &str, max: i32, window_ms: i64) -> Self {
        Self {
            counter,
            name: name.to_owned(),
            max,
            window_ms,
        }
    }

    /// Counts `cost` hits and says whether `key` is still within the limit. Also counts an IPv6
    /// client's wider network (`wide_key`), at `WIDE_FACTOR` times the limit: `take`.
    ///
    /// # Errors
    /// The database fails.
    pub async fn take(&self, key: &str, cost: i32) -> Result<bool, ApiError> {
        let count = self
            .counter
            .add(&format!("{}:{key}", self.name), self.window_ms, cost)
            .await?;
        if count > self.max {
            return Ok(false);
        }
        let Some(wide) = wide_key(key) else {
            return Ok(true);
        };
        let wide_count = self
            .counter
            .add(&format!("{}:{wide}", self.name), self.window_ms, cost)
            .await?;
        Ok(wide_count <= wide_max(self.max))
    }

    /// Whether `key` has used up its limit; counts nothing.
    ///
    /// # Errors
    /// The database fails.
    pub async fn used(&self, key: &str) -> Result<bool, ApiError> {
        let key = format!("{}:{key}", self.name);
        Ok(self.counter.get(&key, self.window_ms).await? >= self.max)
    }
}

/// A limit's `max` for a client's wider network: `max * WIDE_FACTOR`.
#[must_use]
pub fn wide_max(max: i32) -> i32 {
    max.saturating_mul(i32::try_from(WIDE_FACTOR).unwrap_or(i32::MAX))
}

/// Counts per key in fixed windows that start with their first hit, in this process' memory
/// only (limits.ts `RateLimiter`): for limits TS keeps in memory too, such as the feedback and
/// usage routes' per address, which no database may hold.
#[derive(Debug)]
pub struct RateLimiter {
    max: u64,
    window: Duration,
    windows: Mutex<Windows>,
}

/// The keys' windows: their count and first hit.
#[derive(Debug)]
struct Windows {
    of: BTreeMap<String, (u64, Instant)>,
    /// When the ended ones were last dropped.
    swept: Option<Instant>,
}

impl RateLimiter {
    /// At most `max` per `window` for each key.
    #[must_use]
    pub const fn new(max: u64, window: Duration) -> Self {
        Self {
            max,
            window,
            windows: Mutex::new(Windows {
                of: BTreeMap::new(),
                swept: None,
            }),
        }
    }

    /// Counts one hit for `key` now: `take(key)`.
    pub fn take(&self, key: &str) -> bool {
        self.take_at(key, Instant::now(), 1)
    }

    /// Counts `cost` hits for `key` at `now` and says whether it's still within the limit, for an
    /// IPv6 client's wider network too, as [`SharedLimiter::take`]: `take(key, now, cost)`.
    pub fn take_at(&self, key: &str, now: Instant, cost: u64) -> bool {
        self.count(key, now, cost, self.max)
            && wide_key(key).is_none_or(|wide| {
                let max = self.max.saturating_mul(u64::from(WIDE_FACTOR));
                self.count(&wide, now, cost, max)
            })
    }

    fn count(&self, key: &str, now: Instant, cost: u64, max: u64) -> bool {
        let mut windows = self.windows.lock().unwrap_or_else(PoisonError::into_inner);
        let window = self.window;
        // The ended windows go with a hit, at most once per window.
        if windows
            .swept
            .is_none_or(|at| now.duration_since(at) > window)
        {
            windows
                .of
                .retain(|_, (_, since)| now.duration_since(*since) <= window);
            windows.swept = Some(now);
        }
        match windows.of.get_mut(key) {
            Some((count, since)) if now.duration_since(*since) <= window => {
                *count = count.saturating_add(cost);
                *count <= max
            }
            _ => {
                windows.of.insert(key.to_owned(), (cost, now));
                max >= cost
            }
        }
    }

    /// Whole seconds until `key`'s window ends, at least 1: a 429's `Retry-After`
    /// (`retryAfter`).
    pub fn retry_after(&self, key: &str, now: Instant) -> u64 {
        let windows = self.windows.lock().unwrap_or_else(PoisonError::into_inner);
        let left = windows.of.get(key).map_or(Duration::ZERO, |(_, since)| {
            (*since + self.window).saturating_duration_since(now)
        });
        left.as_millis()
            .div_ceil(1000)
            .max(1)
            .try_into()
            .unwrap_or(u64::MAX)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_goes_once_its_window_has_ended() {
        let limiter = RateLimiter::new(5, Duration::from_secs(3600));
        let t0 = Instant::now();
        let after = |hours: u64| t0 + Duration::from_secs(hours * 3600 + 1);
        limiter.take_at("a", t0, 1);
        limiter.take_at("b", after(0), 1);
        assert!(format!("{limiter:?}").contains("\"a\""));
        limiter.take_at("b", after(2), 1);
        assert!(!format!("{limiter:?}").contains("\"a\""));
    }

    #[test]
    fn a_window_counts_then_starts_again() {
        let limiter = RateLimiter::new(2, Duration::from_secs(60));
        let t0 = Instant::now();
        assert!(limiter.take_at("a", t0, 1));
        assert!(limiter.take_at("a", t0 + Duration::from_secs(1), 1));
        assert!(!limiter.take_at("a", t0 + Duration::from_secs(2), 1));
        // Another key has its own window.
        assert!(limiter.take_at("b", t0, 1));
        assert_eq!(
            limiter.retry_after("a", t0 + Duration::from_millis(30_500)),
            30
        );
        assert_eq!(limiter.retry_after("a", t0 + Duration::from_secs(61)), 1);
        assert_eq!(limiter.retry_after("unknown", t0), 1);
        // Exactly at the window's end it still counts (`now - since > windowMs` starts anew).
        assert!(!limiter.take_at("a", t0 + Duration::from_secs(60), 1));
        assert!(limiter.take_at("a", t0 + Duration::from_millis(60_001), 1));
    }

    #[test]
    fn a_cost_over_the_limit_is_refused_at_once() {
        let limiter = RateLimiter::new(10, Duration::from_secs(60));
        let t0 = Instant::now();
        assert!(!limiter.take_at("a", t0, 11));
        assert!(limiter.take_at("b", t0, 10));
        assert!(!limiter.take_at("b", t0, 1));
    }
}
