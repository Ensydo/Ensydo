//! The heavy work a flow hands to the shell ([`Effect::Compute`](crate::Effect::Compute)): pure
//! functions with no core, no state and nothing shared, so a shell runs them on a worker thread
//! while the core's one thread keeps answering the view. Argon2id of the login keys takes
//! 0.5–1 s on a phone.

use ensydo_kernel::keys::{DEFAULT_KDF, LoginKeyPair, new_login_keys};
use ensydo_kernel::legacy_labels::{AllLoginKeys, derive_all_login_keys};

use crate::boundary::{Answer, ComputeOp, Computed, KeyPair, SecretKey};
use crate::features::account::{Sensitive, key_failure};

/// Runs `op`: the answer a shell hands to [`crate::Core::resolve`]. Never call it on the UI
/// thread nor on the core's own (`crates/docs/core-pattern.md`, "Heavy work off the core's
/// thread"). Ports `deriveAllLoginKeys` and `newLoginKeys` as the web runs them in its KDF
/// worker (`apps/web/src/lib/kdf.worker.ts`, started by `kdf.ts`).
#[must_use]
pub fn compute(op: ComputeOp) -> Answer {
    match op {
        ComputeOp::LoginKeys {
            email,
            password,
            params,
            fresh,
        } => {
            let keys = if fresh {
                new_login_keys(&email, password.expose(), DEFAULT_KDF).map(|(now, kdf)| {
                    AllLoginKeys {
                        now,
                        kdf,
                        old: None,
                    }
                })
            } else {
                derive_all_login_keys(&email, password.expose(), &params)
            };
            Answer::Computed(match keys {
                Ok(keys) => Computed::LoginKeys {
                    now: pair(&keys.now),
                    kdf: keys.kdf,
                    old: keys.old.as_ref().map(pair),
                },
                Err(e) => {
                    let failure = key_failure(&e);
                    Computed::Failed {
                        code: failure.code,
                        message: failure.message,
                    }
                }
            })
        }
    }
}

fn pair(keys: &LoginKeyPair) -> KeyPair {
    KeyPair {
        auth_key: Sensitive::from(keys.auth_key.clone()),
        wrap_key: SecretKey(keys.wrap_key.clone()),
    }
}
