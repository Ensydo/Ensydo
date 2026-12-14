//! Plans for hosted sync: the parts of `apps/server/src/billing.ts` other routes read (an
//! account's plan as the app and the admin's list show it, free plans an admin gives, the lists
//! whose owner's plan doesn't sync). The providers, the checkout and the trial are billing's own
//! routes, not ported yet: a server with `BILLING` on refuses to start (config.rs).
//!
//! Who pays is a billing account (`billing_accounts`): a person's own, or a team's they hold a
//! seat in. An account has subscriptions at payment providers (at most one live) and grants: free
//! sync from an admin, or a new account's trial.

use std::collections::{BTreeMap, BTreeSet};

use deadpool_postgres::GenericClient;
use serde::Serialize;
use uuid::Uuid;

use crate::error::ApiError;

const DAY_MS: i64 = 24 * 60 * 60_000;
/// A failed payment keeps sync on this long while the provider retries: `PAST_DUE_GRACE_MS`.
pub const PAST_DUE_GRACE_MS: i64 = 14 * DAY_MS;
/// A paid period that ended without word of the renewal keeps syncing this long (a late
/// webhook): `RENEWAL_GRACE_MS`.
pub const RENEWAL_GRACE_MS: i64 = 3 * DAY_MS;

/// A subscription as its provider last reported it: `SubscriptionRow`. Times are milliseconds
/// since the epoch, as JavaScript's `Date` holds them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Subscription {
    /// Who bills it (`creem`, `google_play`, `sandbox`).
    pub provider: Option<String>,
    /// Our price: `month` or `year`.
    pub price_id: String,
    /// `trialing`, `active`, `past_due`, `paused` or `canceled`.
    pub status: String,
    /// Paid through.
    pub period_end: Option<i64>,
    /// Cancelled: ends at `period_end`.
    pub cancel_at_period_end: bool,
    /// Since when a payment fails.
    pub past_due_since: Option<i64>,
}

/// Free sync: `GrantRow`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Grant {
    /// `free` from an admin; `trial`: a new account's free days.
    pub kind: String,
    /// None: for good.
    pub until: Option<i64>,
    /// The server's own: its admins sync free for good (not stored, [`billing_of`] adds it).
    pub admin: bool,
}

/// What a person's billing accounts hold: `Billing`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Billing {
    /// Subscriptions.
    pub subscriptions: Vec<Subscription>,
    /// Grants.
    pub grants: Vec<Grant>,
}

/// Whether a subscription lets its account's lists sync at `now`: `subscriptionSyncs`.
#[must_use]
pub fn subscription_syncs(s: &Subscription, now: i64) -> bool {
    if s.status == "paused" || s.status == "canceled" {
        return false;
    }
    // `trialing` and `active` alike: paid through period_end. A failed payment gets 14 days,
    // whatever the period says.
    if s.status == "past_due"
        && let Some(since) = s.past_due_since
    {
        return now - since <= PAST_DUE_GRACE_MS;
    }
    let Some(end) = s.period_end else {
        return false;
    };
    // A cancelled one ends at the period's end: no renewal is coming late.
    let grace = if s.cancel_at_period_end {
        0
    } else {
        RENEWAL_GRACE_MS
    };
    end + grace > now
}

/// `grantSyncs`
#[must_use]
pub fn grant_syncs(g: &Grant, now: i64) -> bool {
    g.until.is_none_or(|until| until > now)
}

/// Whether a person's plan lets the lists they own sync at `now`: `syncs`.
#[must_use]
pub fn syncs(b: Option<&Billing>, now: i64) -> bool {
    b.is_some_and(|b| {
        b.subscriptions.iter().any(|s| subscription_syncs(s, now))
            || b.grants.iter().any(|g| grant_syncs(g, now))
    })
}

/// An account's plan as the app shows it: `PlanInfo`, its fields in `planInfo`'s order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanInfo {
    /// `month`, `year` or `free`.
    pub plan: &'static str,
    /// `active`, `past_due` or `paused`.
    pub status: &'static str,
    /// Paid through, or free until (ISO); None: free for good.
    pub until: Option<String>,
    /// The lists this account owns sync now.
    pub syncs: bool,
    /// Given by an admin, not bought.
    pub given: bool,
    /// `web` or `google_play`: where a bought plan is billed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub store: Option<&'static str>,
    /// Cancelled: ends at `until`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ends: Option<bool>,
    /// A new account's free days.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trial: Option<bool>,
    /// Free because this account runs the server.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub admin: Option<bool>,
    /// Paid during the trial: the trial's end, when the paid time starts.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trial_until: Option<String>,
    /// A trial that ended without a plan: when the server copy goes.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deletes: Option<String>,
}

/// A time as JavaScript's `Date#toISOString` writes it, the years past 9999 (which an admin's
/// free plan can reach) as `+010000` too.
#[must_use]
pub fn iso_ms(ms: i64) -> String {
    let days = ms.div_euclid(DAY_MS);
    let of_day = ms.rem_euclid(DAY_MS);
    let (year, month, day) = civil_from_days(days);
    let year = if (0..=9999).contains(&year) {
        format!("{year:04}")
    } else {
        format!(
            "{}{:06}",
            if year < 0 { '-' } else { '+' },
            year.unsigned_abs()
        )
    };
    format!(
        "{year}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        of_day / 3_600_000,
        of_day / 60_000 % 60,
        of_day / 1000 % 60,
        of_day % 1000
    )
}

/// Days since 1970-01-01 of a date in the proleptic Gregorian calendar; a day past the month's
/// end runs on into the next month, as JavaScript's `Date` does (`days_from_civil`, H. Hinnant).
#[must_use]
pub fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let of_era = year.rem_euclid(400);
    let of_year = (153 * (if month > 2 { month - 3 } else { month + 9 }) + 2) / 5;
    let of_era_day = of_era * 365 + of_era / 4 - of_era / 100 + of_year;
    era * 146_097 + of_era_day - 719_468 + day - 1
}

/// The date of a day since 1970-01-01: (year, month, day), the inverse of [`days_from_civil`].
#[must_use]
pub fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let of_era = z.rem_euclid(146_097);
    let year_of_era = (of_era - of_era / 1460 + of_era / 36_524 - of_era / 146_096) / 365;
    let of_year = of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let mp = (5 * of_year + 2) / 153;
    let day = of_year - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    (year, month, day)
}

fn sub_info(s: &Subscription, on: bool) -> PlanInfo {
    PlanInfo {
        plan: if s.price_id == "year" {
            "year"
        } else {
            "month"
        },
        status: match (on, s.status.as_str()) {
            (true, "past_due") => "past_due",
            (true, _) => "active",
            (false, _) => "paused",
        },
        until: s.period_end.map(iso_ms),
        syncs: on,
        given: false,
        store: s.provider.as_deref().filter(|p| !p.is_empty()).map(|p| {
            if p == "google_play" {
                "google_play"
            } else {
                "web"
            }
        }),
        ends: (s.cancel_at_period_end && on).then_some(true),
        trial: None,
        admin: None,
        trial_until: None,
        deletes: None,
    }
}

fn grant_info(g: &Grant, on: bool) -> PlanInfo {
    PlanInfo {
        plan: "free",
        status: if on { "active" } else { "paused" },
        until: g.until.map(iso_ms),
        syncs: on,
        given: g.kind == "free",
        store: None,
        ends: None,
        trial: (g.kind == "trial").then_some(true),
        admin: g.admin.then_some(true),
        trial_until: None,
        deletes: None,
    }
}

/// What the app shows (GET /api/me) and the admin's list: what counts now, else the latest;
/// None for nothing: `planInfo`. `keep_days` (`TRIAL_KEEP_DAYS`): a trial that ended without a
/// plan says when its server copy goes.
#[must_use]
pub fn plan_info(b: Option<&Billing>, now: i64, keep_days: Option<i64>) -> Option<PlanInfo> {
    let b = b?;
    // Newest period first (none last); grants for good first, then the latest end. Stable, as
    // Array#sort is.
    let mut subs: Vec<&Subscription> = b.subscriptions.iter().collect();
    subs.sort_by_key(|s| std::cmp::Reverse(s.period_end.unwrap_or(0)));
    let mut grants: Vec<&Grant> = b.grants.iter().collect();
    grants.sort_by_key(|g| std::cmp::Reverse(g.until.map_or(i128::MAX, i128::from)));
    if let Some(paid) = subs.iter().find(|s| subscription_syncs(s, now)) {
        let mut info = sub_info(paid, true);
        // Paid during the trial: its paid time starts when the trial ends.
        let trial = grants
            .iter()
            .find(|g| g.kind == "trial" && g.until.is_some_and(|u| u > now));
        if paid.status == "trialing" {
            info.trial_until = trial.and_then(|g| g.until).map(iso_ms);
        }
        return Some(info);
    }
    if let Some(given) = grants.iter().find(|g| grant_syncs(g, now)) {
        return Some(grant_info(given, true));
    }
    if let Some(sub) = subs.first() {
        return Some(sub_info(sub, false));
    }
    let last = grants.first()?;
    let mut info = grant_info(last, false);
    // Only a trial that ended: its server copy goes TRIAL_KEEP_DAYS after.
    if last.kind == "trial"
        && let (Some(until), Some(keep)) = (last.until, keep_days)
        && grants.iter().all(|g| g.kind == "trial")
    {
        info.deletes = Some(iso_ms(until + keep * DAY_MS));
    }
    Some(info)
}

/// SQL for a `timestamptz` as JavaScript's `Date#getTime()`: whole milliseconds.
fn ms(column: &str) -> String {
    format!("floor(extract(epoch from {column}) * 1000)::int8")
}

/// What the billing accounts of these users hold, by user: their person's own account and the
/// team they hold a seat in. An agent's are its person's. Users without any are left out:
/// `billingOf`.
///
/// # Errors
/// The database fails.
pub async fn billing_of(
    db: &impl GenericClient,
    users: &[Uuid],
) -> Result<BTreeMap<Uuid, Billing>, ApiError> {
    let mut out = BTreeMap::<Uuid, Billing>::new();
    if users.is_empty() {
        return Ok(out);
    }
    let unique: Vec<Uuid> = users
        .iter()
        .copied()
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    let sql = format!(
        "with people as (
           select id, coalesce(owner_id, id) as person from users where id = any($1)),
         accounts as (
           select p.id as user_id, a.id from people p join billing_accounts a on a.person_id = p.person
           union
           select p.id, m.account_id from people p
           join billing_members m on m.user_id = p.person and m.seat)
         select a.user_id, 'sub' as kind, s.provider, s.price_id, s.status::text as status,
           {period_end} as period_end, s.cancel_at_period_end, {past_due} as past_due_since,
           null::int8 as until, null::text as grant_kind
         from accounts a join subscriptions s on s.account_id = a.id
         union all
         select a.user_id, 'grant', null, null, null, null, false, null, {until}, g.kind::text
         from accounts a join grants g on g.account_id = a.id
         union all
         select p.id, 'grant', null, null, null, null, false, null, null, 'admin'
         from people p join users u on u.id = p.person and u.role = 'admin'",
        period_end = ms("s.period_end"),
        past_due = ms("s.past_due_since"),
        until = ms("g.until"),
    );
    for row in db.query(&sql, &[&unique]).await? {
        let user: Uuid = row.try_get("user_id")?;
        let kind: String = row.try_get("kind")?;
        let b = out.entry(user).or_default();
        if kind == "grant" {
            let grant_kind: Option<String> = row.try_get("grant_kind")?;
            b.grants.push(match grant_kind.as_deref() {
                Some("admin") => Grant {
                    kind: "free".into(),
                    until: None,
                    admin: true,
                },
                other => Grant {
                    kind: other.unwrap_or("free").to_owned(),
                    until: row.try_get("until")?,
                    admin: false,
                },
            });
        } else {
            b.subscriptions.push(Subscription {
                provider: row.try_get("provider")?,
                price_id: row
                    .try_get::<_, Option<String>>("price_id")?
                    .unwrap_or_default(),
                status: row
                    .try_get::<_, Option<String>>("status")?
                    .unwrap_or_default(),
                period_end: row.try_get("period_end")?,
                cancel_at_period_end: row.try_get("cancel_at_period_end")?,
                past_due_since: row.try_get("past_due_since")?,
            });
        }
    }
    Ok(out)
}

/// The plan that counts for a user (an agent's is its person's); empty for none: `planOf`.
///
/// # Errors
/// The database fails.
pub async fn plan_of(db: &impl GenericClient, user: Uuid) -> Result<Billing, ApiError> {
    Ok(billing_of(db, &[user])
        .await?
        .remove(&user)
        .unwrap_or_default())
}

/// Of these users, the ones whose lists don't sync at `now`: `pausedOwners`.
///
/// # Errors
/// The database fails.
pub async fn paused_owners(
    db: &impl GenericClient,
    users: &[Uuid],
    now: i64,
) -> Result<BTreeSet<Uuid>, ApiError> {
    if users.is_empty() {
        return Ok(BTreeSet::new());
    }
    let billing = billing_of(db, users).await?;
    Ok(users
        .iter()
        .filter(|u| !syncs(billing.get(u), now))
        .copied()
        .collect())
}

/// Of the lists records are pushed into, the ones whose owner's plan doesn't sync: their
/// records stay on the device. A list the server doesn't know yet is the pusher's own. Personal
/// and profile spaces always sync: `pausedSpaces`. Only with billing on.
///
/// # Errors
/// The database fails.
pub async fn paused_spaces(
    db: &impl GenericClient,
    user: Uuid,
    spaces: &[Uuid],
    now: i64,
) -> Result<BTreeSet<Uuid>, ApiError> {
    if spaces.is_empty() {
        return Ok(BTreeSet::new());
    }
    let rows = db
        .query(
            "select s.id, s.kind, m.user_id as owner from spaces s
             left join space_members m on m.space_id = s.id and m.role = 'owner'
             where s.id = any($1)",
            &[&spaces],
        )
        .await?;
    let mut known = BTreeMap::<Uuid, (String, Option<Uuid>)>::new();
    for row in rows {
        known.insert(
            row.try_get("id")?,
            (row.try_get("kind")?, row.try_get("owner")?),
        );
    }
    let mut owners = BTreeMap::<Uuid, Uuid>::new();
    for id in spaces {
        match known.get(id) {
            None => {
                owners.insert(*id, user);
            }
            Some((kind, Some(owner))) if kind == "list" => {
                owners.insert(*id, *owner);
            }
            Some(_) => {}
        }
    }
    let people: Vec<Uuid> = owners.values().copied().collect();
    let paused = paused_owners(db, &people, now).await?;
    Ok(owners
        .into_iter()
        .filter(|(_, owner)| paused.contains(owner))
        .map(|(id, _)| id)
        .collect())
}

/// A person's own billing account, made on first use; None for agents and unknown users:
/// `personAccount`.
///
/// # Errors
/// The database fails.
pub async fn person_account(
    db: &impl GenericClient,
    person: Uuid,
) -> Result<Option<Uuid>, ApiError> {
    let made = db
        .query_opt(
            "insert into billing_accounts (kind, person_id)
             select 'person', id from users where id = $1 and owner_id is null
             on conflict (person_id) do nothing
             returning id",
            &[&person],
        )
        .await?;
    if let Some(row) = made {
        return Ok(Some(row.try_get("id")?));
    }
    let found = db
        .query_opt(
            "select id from billing_accounts where person_id = $1",
            &[&person],
        )
        .await?;
    Ok(found.map(|row| row.try_get("id")).transpose()?)
}

/// Gives a person free sync, for good (`until` None) or until a time (ms since the epoch);
/// replaces an admin's grant. False: no such person: `setFreePlan`.
///
/// # Errors
/// The database fails.
pub async fn set_free_plan(
    db: &mut deadpool_postgres::Client,
    user: Uuid,
    by: Option<Uuid>,
    until: Option<i64>,
) -> Result<bool, ApiError> {
    let Some(account) = person_account(&*db, user).await? else {
        return Ok(false);
    };
    let tx = db.transaction().await?;
    // As payments: a trial's server copy isn't deleted while this lands (trial.ts).
    tx.execute(
        "select id from billing_accounts where id = $1 for update",
        &[&account],
    )
    .await?;
    tx.execute(
        "delete from grants where account_id = $1 and kind = 'free'",
        &[&account],
    )
    .await?;
    tx.execute(
        "insert into grants (account_id, kind, until, given_by)
         values ($1, 'free', to_timestamp($2::int8) + $4::int8 * interval '1 millisecond', $3)",
        &[
            &account,
            &until.map(|ms| ms.div_euclid(1000)),
            &by,
            &until.map(|ms| ms.rem_euclid(1000)),
        ],
    )
    .await?;
    tx.commit().await?;
    Ok(true)
}

/// Takes free sync away (a subscription stays: it's the provider's): `removeFreePlan`.
///
/// # Errors
/// The database fails.
pub async fn remove_free_plan(db: &impl GenericClient, user: Uuid) -> Result<(), ApiError> {
    db.execute(
        "delete from grants where kind = 'free' and account_id in
           (select id from billing_accounts where person_id = $1)",
        &[&user],
    )
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_800_000_000_000;

    fn sub(status: &str, period_end: Option<i64>) -> Subscription {
        Subscription {
            provider: Some("sandbox".into()),
            price_id: "year".into(),
            status: status.into(),
            period_end,
            cancel_at_period_end: false,
            past_due_since: None,
        }
    }

    fn grant(kind: &str, until: Option<i64>) -> Grant {
        Grant {
            kind: kind.into(),
            until,
            admin: false,
        }
    }

    #[test]
    fn a_subscription_syncs_through_its_period_and_the_grace() {
        assert!(subscription_syncs(&sub("active", Some(NOW + 1)), NOW));
        assert!(subscription_syncs(&sub("active", Some(NOW - DAY_MS)), NOW));
        assert!(!subscription_syncs(
            &sub("active", Some(NOW - RENEWAL_GRACE_MS)),
            NOW
        ));
        let mut cancelled = sub("active", Some(NOW - 1));
        cancelled.cancel_at_period_end = true;
        assert!(!subscription_syncs(&cancelled, NOW));
        assert!(!subscription_syncs(&sub("paused", Some(NOW + DAY_MS)), NOW));
        let mut late = sub("past_due", None);
        late.past_due_since = Some(NOW - PAST_DUE_GRACE_MS);
        assert!(subscription_syncs(&late, NOW));
        late.past_due_since = Some(NOW - PAST_DUE_GRACE_MS - 1);
        assert!(!subscription_syncs(&late, NOW));
    }

    #[test]
    fn the_plan_shows_what_counts_now_else_the_latest() {
        assert_eq!(plan_info(None, NOW, None), None);
        let admin = Billing {
            subscriptions: vec![],
            grants: vec![Grant {
                kind: "free".into(),
                until: None,
                admin: true,
            }],
        };
        let json = serde_json::to_value(plan_info(Some(&admin), NOW, None)).unwrap();
        assert_eq!(
            json,
            serde_json::json!({"plan": "free", "status": "active", "until": null, "syncs": true,
              "given": true, "admin": true})
        );
        let paid = Billing {
            subscriptions: vec![sub("trialing", Some(NOW + 400 * DAY_MS))],
            grants: vec![grant("trial", Some(NOW + 3 * DAY_MS))],
        };
        let json = serde_json::to_value(plan_info(Some(&paid), NOW, Some(7))).unwrap();
        assert_eq!(json["plan"], "year");
        assert_eq!(json["store"], "web");
        // TS spreads `store` only for a truthy provider.
        let mut blank = sub("active", Some(NOW + DAY_MS));
        blank.provider = Some(String::new());
        let unnamed = serde_json::to_value(sub_info(&blank, true)).unwrap();
        assert!(unnamed.get("store").is_none(), "{unnamed}");
        assert_eq!(json["trialUntil"], iso_ms(NOW + 3 * DAY_MS));
        let ended = Billing {
            subscriptions: vec![],
            grants: vec![grant("trial", Some(NOW - DAY_MS))],
        };
        let info = plan_info(Some(&ended), NOW, Some(7)).unwrap();
        assert_eq!(info.status, "paused");
        assert_eq!(info.trial, Some(true));
        assert_eq!(info.deletes, Some(iso_ms(NOW + 6 * DAY_MS)));
        assert_eq!(plan_info(Some(&ended), NOW, None).unwrap().deletes, None);
    }

    #[test]
    fn grants_for_good_come_first() {
        let b = Billing {
            subscriptions: vec![],
            grants: vec![grant("free", Some(NOW - 2)), grant("free", None)],
        };
        assert_eq!(plan_info(Some(&b), NOW, None).unwrap().until, None);
    }

    #[test]
    fn times_are_written_as_javascript_does() {
        assert_eq!(iso_ms(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso_ms(1_800_000_000_123), "2027-01-15T08:00:00.123Z");
    }
}
