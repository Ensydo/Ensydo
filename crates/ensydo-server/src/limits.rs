//! Counters for rate limits that all instances share: a port of `PgCounter` and `SharedLimiter`
//! from `apps/server/src/limits.ts` (the addresses and networks are in `net`; the in-memory
//! `RateLimiter` and `MemoryCounter` aren't ported).

use std::sync::Arc;

use deadpool_postgres::Pool;

use crate::data_key::DataKey;
use crate::error::ApiError;
use crate::net::{WIDE_FACTOR, wide_key};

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

    /// Deletes the rows whose window has ended for every limit (none is longer than a day):
    /// `sweep`.
    ///
    /// # Errors
    /// The database fails.
    pub async fn sweep(&self) -> Result<u64, ApiError> {
        let db = self.pool.get().await?;
        Ok(db
            .execute(
                "delete from rate_limits where since < now() - interval '1 day'",
                &[],
            )
            .await?)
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
}

/// A limit's `max` for a client's wider network: `max * WIDE_FACTOR`.
#[must_use]
pub fn wide_max(max: i32) -> i32 {
    max.saturating_mul(i32::try_from(WIDE_FACTOR).unwrap_or(i32::MAX))
}
