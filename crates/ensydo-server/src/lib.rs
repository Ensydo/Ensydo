//! The Ensydo server in Rust: a port of `apps/server` (Hono on Node), phase 2 of the Rust
//! roadmap. It serves the same HTTP API over the same Postgres schema (`apps/server/migrations`,
//! used as they are), so the switch needs no data migration. Until then it deploys nowhere: CI
//! runs the black-box API suite (`apps/server/test/api`) against it.
//!
//! Layout: `config` (the `ENSYDO_*` settings, env.ts and config.ts), `db` (the pool and the
//! migrations, db.ts), `http` (the app and its middleware, app.ts), `policy` (who may call each
//! route, routes/policy.ts), `auth` (sessions, auth.ts), `routes` (the handlers, src/routes).
#![forbid(unsafe_code)]

pub mod accounts;
pub mod admin;
pub mod admin_cli;
pub mod auth;
pub mod billing;
pub mod billing_creem;
pub mod billing_play;
pub mod billing_providers;
pub mod calendar;
pub mod config;
pub mod data_key;
pub mod data_key_check;
pub mod db;
pub mod email_codes;
pub mod error;
pub mod feed;
pub mod feedback;
pub mod fetch;
pub mod files;
pub mod google_auth;
pub mod http;
pub mod invitations;
pub mod limits;
pub mod link_title;
pub mod log_format;
pub mod login_devices;
pub mod logins;
pub mod mail;
pub mod net;
pub mod old_labels;
pub mod otel;
pub mod outbound;
pub mod passkeys;
pub mod passwords;
pub mod policy;
pub mod push;
pub mod random;
pub mod releases;
pub mod routes;
pub mod static_files;
pub mod storage;
pub mod sync;
pub mod telemetry;
pub mod trial;
pub mod two_step;
pub mod webauthn;
