//! The Ensydo server: the HTTP API over Postgres (the migrations in `migrations/`, embedded by
//! `build.rs`). CI runs the black-box API suite (`crates/ensydo-server/ts-tests/api`) against it.
//!
//! Layout: `config` (the `ENSYDO_*` settings), `db` (the pool and the migrations), `http`
//! (the app and its middleware), `policy` (who may call each route), `auth` (sessions), `routes`
//! (the handlers).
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
pub mod data_key_change;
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
pub mod jobs;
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
mod unread;
pub mod webauthn;
