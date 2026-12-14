//! Who may call each API route: `apps/server/src/routes/policy.ts` (RtOuA4pZ), read from
//! `fixtures/route-policies.json`, which `apps/server/test/rust-policy-fixture.test.ts` keeps
//! equal to TS's `ROUTE_POLICIES`. A route can only be added to the Rust app with a key that's in
//! the table ([`crate::http::Api::route`]), and the gate it gets comes from there, so the two
//! servers can't gate a route differently.

use std::collections::BTreeMap;

use serde::Deserialize;

/// Who may call a route: policy.ts `Access`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Access {
    /// Anyone, signed in or not.
    Public,
    /// Any session: people, their agents and API-key sessions.
    SignedIn,
    /// A person signed in themselves: never an agent, never an API-key session.
    Human,
    /// The instance's admins, signed in themselves.
    Admin,
    /// The feedback inbox's readers: admins and the agents they allowed (checked by the route).
    Feedback,
}

/// What in the path the caller must have a part in: policy.ts `Scope`. Checked by the routes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Scope {
    /// A list the caller is a member of.
    Member,
    /// A list the caller owns.
    Owner,
    /// The caller's own agent, key, session, passkey or device link.
    Own,
    /// A share offered to the caller.
    Recipient,
}

/// One route's policy: policy.ts `RoutePolicy`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Policy {
    /// Who may call it.
    pub access: Access,
    /// Why a public route is safe.
    #[serde(default)]
    pub why: Option<String>,
    /// A write the cross-site check lets through even with a session cookie, with the reason
    /// (origin.ts `COOKIELESS_PATHS`).
    #[serde(default)]
    pub cookieless: Option<String>,
    /// On top: the session proved its person within `REAUTH_MS` (`requireRecentAuth`).
    #[serde(default)]
    pub recent: Option<bool>,
    /// What in the path the caller must have a part in.
    #[serde(default)]
    pub scope: Option<Scope>,
}

impl Policy {
    /// Whether the route needs a recent sign-in.
    #[must_use]
    pub fn needs_recent(&self) -> bool {
        self.recent == Some(true)
    }
}

/// The table, keyed `METHOD path` as Hono registers them (`GET /api/spaces/:id/members`).
pub type Policies = BTreeMap<String, Policy>;

/// Why the table couldn't be read.
#[derive(Debug, thiserror::Error)]
#[error("route-policies.json: {0}")]
pub struct PolicyError(String);

/// The table from `fixtures/route-policies.json`, compiled in: `ROUTE_POLICIES`.
///
/// # Errors
/// The file isn't the table (a test keeps it valid).
pub fn route_policies() -> Result<Policies, PolicyError> {
    serde_json::from_str(include_str!("../fixtures/route-policies.json"))
        .map_err(|err| PolicyError(err.to_string()))
}

/// The paths whose writes never read the session cookie (origin.ts `COOKIELESS_PATHS`): the
/// routes with `cookieless` in the table.
#[must_use]
pub fn cookieless_paths(policies: &Policies) -> Vec<String> {
    policies
        .iter()
        .filter(|(_, p)| p.cookieless.is_some())
        .filter_map(|(key, _)| key.split_once(' ').map(|(_, path)| path.to_owned()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_table_reads() {
        let table = route_policies().unwrap();
        assert!(table.len() > 100);
        assert_eq!(table["GET /api/me"].access, Access::SignedIn);
        assert_eq!(table["GET /api/health"].access, Access::Public);
        let recent = &table["POST /api/passkeys"];
        assert_eq!(
            (recent.access, recent.needs_recent()),
            (Access::Human, true)
        );
        assert_eq!(table["DELETE /api/sessions/:id"].scope, Some(Scope::Own));
        // Every public route says why it's safe.
        for (key, p) in &table {
            assert_eq!(p.access == Access::Public, p.why.is_some(), "{key}");
        }
    }

    #[test]
    fn cookieless_paths_are_origin_ts() {
        assert_eq!(
            cookieless_paths(&route_policies().unwrap()),
            vec!["/api/auth/app-token".to_owned()]
        );
    }
}
