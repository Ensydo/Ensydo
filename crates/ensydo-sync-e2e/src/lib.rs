#![forbid(unsafe_code)]
//! Tests only: the native core (`ensydo-core` answered by `ensydo-store-sqlite`, the stack the
//! Android app takes through `ensydo-core-uniffi`) syncing against the real `ensydo-server` on a
//! fresh Postgres database, over HTTP. The harness is `tests/common/`, the scenarios
//! `tests/scenarios.rs`, the seeded random convergence test `tests/convergence.rs`. They need
//! `TEST_DATABASE_URL` (as `ensydo-server`'s tests); without it they pass doing nothing, except
//! on CI (`CI=true`), where that fails.
