//! Payment providers: billing-providers.ts. Creem for the web, Google Play in the Play build.
//! Each one only translates: what it reports is fetched from its API (a webhook's body is never
//! trusted, only taken as "look again") and goes through [`apply_subscription`], which owns the
//! rules (once per event, newest wins, one live subscription per billing account).

use std::sync::Arc;
use std::time::Duration;

use deadpool_postgres::Pool;
use serde_json::{Value, json};
use tokio_postgres::GenericClient;

use crate::billing::{Applied, LIVE, SubscriptionState, apply_subscription};
use crate::billing_creem::CreemProvider;
use crate::billing_play::{PlayEndpoints, PlayProvider};
use crate::config::{BillingConfig, PriceId};
use crate::db;
use crate::error::ApiError;

/// A subscription as the provider holds it right now: `ProviderSubscription`.
#[derive(Debug, Clone)]
pub struct ProviderSubscription {
    /// The provider's ID of it.
    pub external_id: String,
    /// Our billing account it was bought for (Creem's metadata, Play's
    /// obfuscatedExternalAccountId), as the provider has it.
    pub account_id: Option<String>,
    /// The provider's customer, for its portal.
    pub customer_id: Option<String>,
    /// The store's product, as bought.
    pub product: String,
    /// Our price for it; None: a product the config doesn't know.
    pub price_id: Option<PriceId>,
    /// One of [`LIVE`] or `canceled`.
    pub status: String,
    /// Paid until (JavaScript milliseconds).
    pub period_end: Option<i64>,
    /// It ends at the period's end.
    pub cancel_at_period_end: bool,
    /// When it was fetched: a state fetched later is newer.
    pub at: i64,
    /// The subscription it continues (Play's linked token).
    pub replaces: Option<String>,
    /// It ends the account's free trial.
    pub ends_trial: bool,
    /// The provider's answer, kept 90 days.
    pub raw: Value,
}

/// A payment provider set up on this server: `BillingProvider`.
#[derive(Debug)]
#[expect(
    clippy::large_enum_variant,
    reason = "one of each is made at start and shared behind an Arc"
)]
pub enum Provider {
    /// Creem, on the web.
    Creem(CreemProvider),
    /// Google Play, in the Play build.
    Play(PlayProvider),
}

impl Provider {
    /// `subscriptions.provider`.
    #[must_use]
    pub const fn id(&self) -> &'static str {
        match self {
            Self::Creem(_) => "creem",
            Self::Play(_) => "google_play",
        }
    }

    /// The subscription's current state; None: the provider no longer knows it.
    ///
    /// # Errors
    /// The provider's API failing.
    pub async fn current(&self, id: &str) -> Result<Option<ProviderSubscription>, ApiError> {
        match self {
            Self::Creem(c) => c.current(id).await.map_err(internal),
            Self::Play(p) => p.current(id).await.map_err(internal),
        }
    }

    /// A raced second subscription (`duplicate`): stop it at once and refund all it was charged.
    ///
    /// # Errors
    /// The provider's API failing.
    pub async fn refund(&self, id: &str) -> Result<(), ApiError> {
        match self {
            Self::Creem(c) => c.refund(id).await.map_err(internal),
            Self::Play(p) => p.refund(id).await.map_err(internal),
        }
    }

    /// Its account is deleted, or it was voided: no more charges.
    ///
    /// # Errors
    /// The provider's API failing.
    pub async fn cancel(&self, id: &str) -> Result<(), ApiError> {
        match self {
            Self::Creem(c) => c.cancel(id).await.map_err(internal),
            Self::Play(p) => p.cancel(id).await.map_err(internal),
        }
    }

    /// After a state is stored, what the provider needs (Play: acknowledge a new purchase).
    async fn settle(&self, sub: &ProviderSubscription, applied: Applied) -> Result<(), ApiError> {
        match self {
            Self::Creem(_) => Ok(()),
            Self::Play(p) => p.settle(sub, applied).await.map_err(internal),
        }
    }
}

fn internal(err: impl std::fmt::Display) -> ApiError {
    ApiError::Internal(err.to_string())
}

/// The providers a server's billing config sets up (none for the sandbox alone):
/// `billingProviders`.
#[derive(Debug, Default)]
pub struct Providers {
    list: Vec<Arc<Provider>>,
}

impl Providers {
    /// From the config.
    ///
    /// # Errors
    /// The system's CA certificates can't be read, or Play's service account key isn't an RSA
    /// key.
    pub fn new(billing: Option<&BillingConfig>) -> Result<Self, String> {
        Self::with_play_endpoints(billing, None)
    }

    /// From the config, with Play's calls going to `play` instead of Google (tests).
    ///
    /// # Errors
    /// As [`Self::new`].
    pub fn with_play_endpoints(
        billing: Option<&BillingConfig>,
        play: Option<PlayEndpoints>,
    ) -> Result<Self, String> {
        let mut list = Vec::new();
        if let Some(creem) = billing.and_then(|b| b.creem.clone()) {
            let creem = CreemProvider::new(creem).map_err(|e| e.to_string())?;
            list.push(Arc::new(Provider::Creem(creem)));
        }
        if let Some(config) = billing.and_then(|b| b.play.clone()) {
            let provider = match play {
                Some(endpoints) => PlayProvider::with_endpoints(config, endpoints),
                None => PlayProvider::new(config),
            }?;
            list.push(Arc::new(Provider::Play(provider)));
        }
        Ok(Self { list })
    }

    /// The one with this ID.
    #[must_use]
    pub fn get(&self, id: &str) -> Option<&Arc<Provider>> {
        self.list.iter().find(|p| p.id() == id)
    }

    /// Creem's, when it's set up.
    #[must_use]
    pub fn creem(&self) -> Option<&CreemProvider> {
        self.list.iter().find_map(|p| match &**p {
            Provider::Creem(c) => Some(c),
            Provider::Play(_) => None,
        })
    }

    /// Play's, when it's set up.
    #[must_use]
    pub fn play(&self) -> Option<&PlayProvider> {
        self.list.iter().find_map(|p| match &**p {
            Provider::Play(p) => Some(p),
            Provider::Creem(_) => None,
        })
    }

    /// None set up.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.list.is_empty()
    }

    fn ids(&self) -> Vec<String> {
        self.list.iter().map(|p| p.id().to_owned()).collect()
    }
}

/// What an event or a re-check did: `Reported`. `Claimed`: it continues a subscription of
/// another billing account (a purchase is never moved); `UnknownProduct`: the config has no
/// price for it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    /// What [`apply_subscription`] did, or `NoAccount` for a purchase with no account of ours.
    Applied(Applied),
    /// The config has no price for its product.
    UnknownProduct,
    /// It continues another account's subscription.
    Claimed,
    /// The provider no longer knows it.
    Gone,
}

/// An event's report.
#[derive(Debug)]
pub struct Reported {
    /// What it did.
    pub outcome: Outcome,
    /// The subscription, unless gone.
    pub sub: Option<ProviderSubscription>,
}

/// The event a report is for: a webhook's ID, or a new one for a verify call or a re-check.
#[derive(Debug)]
pub struct Event<'a> {
    /// Counts once.
    pub id: &'a str,
    /// What happened, as the provider names it.
    pub kind: &'a str,
    /// The webhook's body, kept 90 days.
    pub payload: Option<Value>,
    /// The provider says it's void (a refund or a chargeback): it ends now, whatever its state.
    pub ended: bool,
}

/// `UUID` in billing-providers.ts: the hyphenated form only, any case.
fn is_uuid(s: &str) -> bool {
    s.len() == 36
        && s.char_indices().all(|(i, c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                c == '-'
            } else {
                c.is_ascii_hexdigit()
            }
        })
}

/// Fetches a subscription from its provider and applies it, as `event`: `report`.
///
/// # Errors
/// The provider or the database failing.
pub async fn report(
    pool: &Pool,
    provider: &Provider,
    external_id: &str,
    event: Event<'_>,
) -> Result<Reported, ApiError> {
    let Some(mut sub) = provider.current(external_id).await? else {
        // Nothing left there to bill or to refund.
        pool.get()
            .await?
            .execute(
                "update subscriptions set status = 'canceled', refund_due = false, updated_at = now()
                 where provider = $1 and external_id = $2
                   and (status <> 'canceled' or refund_due)",
                &[&provider.id(), &external_id],
            )
            .await?;
        return Ok(Reported {
            outcome: Outcome::Gone,
            sub: None,
        });
    };
    if event.ended {
        sub.status = "canceled".into();
        if sub.period_end.is_none_or(|end| end > sub.at) {
            sub.period_end = Some(sub.at);
        }
    }
    let Some(price) = sub.price_id else {
        tracing::error!(
            "billing: {} product {} is in no price (config)",
            provider.id(),
            sub.product
        );
        return Ok(Reported {
            outcome: Outcome::UnknownProduct,
            sub: Some(sub),
        });
    };
    let mut db = pool.get().await?;
    // Rows it continues (Play's linked token): who they belong to decides.
    let continues = sub.replaces.as_deref().unwrap_or(&sub.external_id);
    let linked: Vec<String> = db
        .query(
            "select account_id::text as account_id from subscriptions
             where provider = $1 and external_id = any($2)",
            &[&provider.id(), &vec![sub.external_id.as_str(), continues]],
        )
        .await?
        .iter()
        .map(|r| r.try_get("account_id"))
        .collect::<Result<_, _>>()?;
    // A resubscribe from the store's own pages may carry no account: the one it continues.
    if sub.account_id.as_deref().is_none_or(str::is_empty)
        && let [only] = linked.as_slice()
    {
        sub.account_id = Some(only.clone());
    }
    let account = match sub.account_id.as_deref() {
        Some(a) if is_uuid(a) => a.to_owned(),
        _ => {
            return Ok(Reported {
                outcome: Outcome::Applied(Applied::NoAccount),
                sub: Some(sub),
            });
        }
    };
    if linked.iter().any(|l| *l != account) {
        tracing::error!(
            "billing: {} purchase continues another account's subscription",
            provider.id()
        );
        return Ok(Reported {
            outcome: Outcome::Claimed,
            sub: Some(sub),
        });
    }
    let account_id = uuid::Uuid::parse_str(&account).map_err(internal)?;
    let state = SubscriptionState {
        provider: provider.id().to_owned(),
        event_id: event.id.to_owned(),
        event_kind: event.kind.to_owned(),
        account_id,
        external_id: sub.external_id.clone(),
        customer_id: sub.customer_id.clone(),
        price_id: price.as_str().to_owned(),
        status: sub.status.clone(),
        period_end: sub.period_end,
        cancel_at_period_end: sub.cancel_at_period_end,
        at: sub.at,
        replaces: sub.replaces.clone(),
        ends_trial: sub.ends_trial,
        payload: Some(json!({ "event": event.payload.unwrap_or(Value::Null), "fetched": sub.raw })),
        voided: event.ended,
    };
    let applied = apply_subscription(&mut db, &state).await?;
    drop(db);
    // Voided: no further charges either (it ended here for good already).
    if event.ended
        && !sub.raw.is_null()
        && applied != Applied::Seen
        && let Err(err) = provider.cancel(&sub.external_id).await
    {
        tracing::error!(
            "billing: stopping a voided {} subscription failed: {err}",
            provider.id()
        );
    }
    settle_refund(pool, provider, &sub.external_id).await?;
    provider.settle(&sub, applied).await?;
    Ok(Reported {
        outcome: Outcome::Applied(applied),
        sub: Some(sub),
    })
}

/// Refunds a duplicate its provider still has to (also one an earlier try failed on). Claimed
/// first, so a webhook and the re-check never refund it twice; given back if it failed:
/// `settleRefund`.
async fn settle_refund(
    pool: &Pool,
    provider: &Provider,
    external_id: &str,
) -> Result<(), ApiError> {
    let db = pool.get().await?;
    let Some(due) = db
        .query_opt(
            "update subscriptions set refund_due = false
             where provider = $1 and external_id = $2 and refund_due
             returning id",
            &[&provider.id(), &external_id],
        )
        .await?
    else {
        return Ok(());
    };
    let id: uuid::Uuid = due.try_get("id")?;
    drop(db);
    if let Err(err) = provider.refund(external_id).await {
        pool.get()
            .await?
            .execute(
                "update subscriptions set refund_due = true where id = $1",
                &[&id],
            )
            .await?;
        return Err(err);
    }
    Ok(())
}

/// A subscription that still bills at its provider (or a duplicate still to refund there): it
/// stops before its account is deleted, or the person keeps paying for nothing.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct StillBilling {
    provider: String,
    external_id: String,
    refund_due: bool,
}

/// What still bills for this person.
///
/// # Errors
/// The database failing.
pub async fn still_billing(
    db: &impl GenericClient,
    person: uuid::Uuid,
) -> Result<Vec<StillBilling>, ApiError> {
    // Also a duplicate still to refund: it's live at its provider until then.
    db.query(
        "select s.provider, s.external_id, s.refund_due from subscriptions s
             join billing_accounts a on a.id = s.account_id
             where a.person_id = $1 and (s.status = any($2) or s.refund_due)
               and s.provider <> 'sandbox'",
        &[&person, &LIVE.as_slice()],
    )
    .await?
    .iter()
    .map(|row| {
        Ok(StillBilling {
            provider: row.try_get("provider")?,
            external_id: row.try_get("external_id")?,
            refund_due: row.try_get("refund_due")?,
        })
    })
    .collect()
}

/// Stops these at their providers. False: one of them couldn't be stopped (its provider isn't
/// set up here or didn't answer); nothing should be deleted then. The provider may take its
/// time: never called with a database connection held.
pub async fn stop_billing(providers: &Providers, subs: &[StillBilling]) -> bool {
    for sub in subs {
        let Some(provider) = providers.get(&sub.provider) else {
            return false;
        };
        let done = if sub.refund_due {
            provider.refund(&sub.external_id).await
        } else {
            provider.cancel(&sub.external_id).await
        };
        if let Err(err) = done {
            tracing::error!("billing: cancelling at {} failed: {err}", sub.provider);
            return false;
        }
    }
    true
}

/// Each subscription is fetched again once this long after its last report (`RECHECK_AFTER`).
const RECHECK_AFTER: &str = "20 hours";
/// At most this many per run (every hour): the providers' API limits (`RECHECK_BATCH`).
const RECHECK_BATCH: i64 = 500;

/// What a re-check run did.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Rechecked {
    /// Fetched and applied.
    pub checked: usize,
    /// The provider or the database failed.
    pub failed: usize,
}

/// The re-check: every subscription that isn't canceled is fetched from its provider about once
/// a day, so a lost webhook or a missed notification can't leave a plan on or off for good.
/// Also refunds the duplicates an earlier try couldn't, and empties stored provider payloads
/// after 90 days: `recheckSubscriptions`.
///
/// # Errors
/// The database failing outside one subscription's report.
pub async fn recheck_subscriptions(
    pool: &Pool,
    providers: &Providers,
) -> Result<Rechecked, ApiError> {
    let mut done = Rechecked::default();
    let ids = providers.ids();
    if !ids.is_empty() {
        let due = pool
            .get()
            .await?
            .query(
                &format!(
                    "select id, provider, external_id from subscriptions
                     where provider = any($1)
                       and (refund_due or (status <> 'canceled'
                            and updated_at < now() - interval '{RECHECK_AFTER}'))
                     order by updated_at limit {RECHECK_BATCH}"
                ),
                &[&ids],
            )
            .await?;
        for row in due {
            let id: uuid::Uuid = row.try_get("id")?;
            let name: String = row.try_get("provider")?;
            let external: String = row.try_get("external_id")?;
            let Some(provider) = providers.get(&name) else {
                continue;
            };
            let event_id = format!("recheck-{}", crate::feedback::random_uuid());
            let one = async {
                let r = report(
                    pool,
                    provider,
                    &external,
                    Event {
                        id: &event_id,
                        kind: "recheck",
                        payload: None,
                        ended: false,
                    },
                )
                .await?;
                // Nothing new (an event raced it): checked all the same.
                if !matches!(
                    r.outcome,
                    Outcome::Applied(Applied::Applied | Applied::Duplicate)
                ) {
                    pool.get()
                        .await?
                        .execute(
                            "update subscriptions set updated_at = now() where id = $1",
                            &[&id],
                        )
                        .await?;
                }
                Ok::<(), ApiError>(())
            };
            match one.await {
                Ok(()) => done.checked += 1,
                Err(err) => {
                    done.failed += 1;
                    tracing::error!("billing: re-check at {name} failed: {err}");
                }
            }
        }
    }
    let db = pool.get().await?;
    // The re-check's own events (one a day each) only matter while they're fresh.
    db.execute(
        "delete from billing_events where kind = 'recheck' and received_at < now() - interval '90 days'",
        &[],
    )
    .await?;
    db.execute(
        "update billing_events set payload = null
         where payload is not null and received_at < now() - interval '90 days'",
        &[],
    )
    .await?;
    Ok(done)
}

/// Runs the re-check now and every hour (one process at a time): `startBillingRecheck`.
pub fn start_billing_recheck(pool: Pool, state: crate::http::AppRef) {
    tokio::spawn(async move {
        let mut every = tokio::time::interval(Duration::from_secs(60 * 60));
        loop {
            every.tick().await;
            let run = db::exclusive(&pool, db::locks::BILLING_RECHECK, || {
                recheck_subscriptions(&pool, &state.providers)
            })
            .await;
            match run {
                Ok(Some(Ok(r))) if r.failed > 0 => {
                    tracing::error!("billing: {} re-check(s) failed", r.failed);
                }
                Ok(Some(Err(err))) => tracing::error!("billing re-check failed: {err}"),
                Err(err) => tracing::error!("billing re-check failed: {err}"),
                _ => {}
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uuids_as_the_pattern_takes_them() {
        assert!(is_uuid("0b9e6a5e-8a39-4c5e-9d2e-3f1a2b3c4d5e"));
        assert!(is_uuid("0B9E6A5E-8A39-4C5E-9D2E-3F1A2B3C4D5E"));
        assert!(!is_uuid("0b9e6a5e8a394c5e9d2e3f1a2b3c4d5e"));
        assert!(!is_uuid("{0b9e6a5e-8a39-4c5e-9d2e-3f1a2b3c4d5e}"));
        assert!(!is_uuid("0b9e6a5e-8a39-4c5e-9d2e-3f1a2b3c4d5g"));
        assert!(!is_uuid(""));
    }
}
