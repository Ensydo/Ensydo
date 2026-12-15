//! Ports of `apps/server/test/config.test.ts` and the env parsing of `env-reference.test.ts`.

use std::collections::{BTreeMap, BTreeSet};

use super::*;

const ENV_TS: &str = include_str!("../../../../apps/server/src/env.ts");
const ENV_REFERENCE_TS: &str = include_str!("../../../../apps/server/src/env-reference.ts");

/// `Buffer.alloc(32, 7).toString('base64')`
const TEST_DATA_KEY: &str = "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=";

fn env(pairs: &[(&str, &str)]) -> Env {
    pairs
        .iter()
        .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
        .collect()
}

fn no_files(_: &str) -> std::io::Result<String> {
    Err(std::io::Error::from(std::io::ErrorKind::NotFound))
}

fn load(e: &Env) -> Result<Config> {
    load_config(e, &no_files)
}

fn err(e: &Env) -> String {
    load(e).unwrap_err().to_string()
}

fn base() -> Env {
    env(&[
        ("DATABASE_URL", "x"),
        ("ENSYDO_DATA_KEY", TEST_DATA_KEY),
        ("ENSYDO_APP_URL", "https://x"),
    ])
}

fn plus(more: &[(&str, &str)]) -> Env {
    let mut e = base();
    e.extend(env(more));
    e
}

fn mail_of(more: &[(&str, &str)]) -> MailConfig {
    load(&plus(more)).unwrap().mail.unwrap()
}

#[test]
fn names_every_missing_variable() {
    assert_eq!(
        err(&env(&[("ENSYDO_SMTP_HOST", "h")])),
        ConfigError::new("Missing required environment variables: DATABASE_URL, APP_URL")
            .to_string()
    );
    assert_eq!(
        err(&env(&[("ENSYDO_SMTP_HOST", "h")])),
        "Missing required environment variables: DATABASE_URL, ENSYDO_APP_URL"
    );
}

fn hosted() -> Env {
    let mut e = base();
    e.insert("ENSYDO_SMTP_HOST".into(), "smtp".into());
    e.insert("ENSYDO_SMTP_FROM".into(), "a@x".into());
    e.extend(env(&[
        ("ENSYDO_PROFILE", "hosted"),
        ("ENSYDO_PASSWORD_SIGNUP", "invite"),
        ("ENSYDO_EMAILS_VERIFIED", "false"),
        ("ENSYDO_USER_DISCOVERY", "off"),
        ("ENSYDO_TELEMETRY_DEFAULT", "false"),
        ("ENSYDO_BILLING", "off"),
        ("ENSYDO_SUPPORT", "off"),
        ("ENSYDO_TRUSTED_PROXIES", "10.0.0.0/8"),
        ("ENSYDO_OPERATOR_NAME", "Op"),
        ("ENSYDO_OPERATOR_EMAIL", "op@x"),
    ]));
    e
}

#[test]
fn hosted_starts_with_every_critical_setting_set() {
    let c = load(&hosted()).unwrap();
    assert_eq!(c.user_discovery, UserDiscovery::Off);
    assert_eq!(c.password_signup, Signup::Invite);
}

#[test]
fn hosted_refuses_to_start_while_one_falls_back_to_its_default() {
    for name in HOSTED_REQUIRED.iter().map(|n| env_name(n)) {
        let mut e = hosted();
        e.remove(&name);
        let m = err(&e);
        assert!(
            m.starts_with(&format!("ENSYDO_PROFILE=hosted: {name} must be set")),
            "{name}: {m}"
        );
        e.insert(name.clone(), " ".into());
        assert!(err(&e).contains("must be set"), "{name}");
    }
}

#[test]
fn hosted_names_every_unset_setting_at_once() {
    let mut e = base();
    e.insert("ENSYDO_PROFILE".into(), "hosted".into());
    let names: Vec<String> = HOSTED_REQUIRED.iter().map(|n| env_name(n)).collect();
    assert_eq!(
        err(&e),
        format!(
            "ENSYDO_PROFILE=hosted: {} must be set; their defaults are for self-hosters",
            names.join(", ")
        )
    );
}

#[test]
fn hosted_wants_user_discovery_decided_not_auto() {
    let mut h = hosted();
    h.insert("ENSYDO_USER_DISCOVERY".into(), "auto".into());
    assert_eq!(
        err(&h),
        "ENSYDO_PROFILE=hosted: ENSYDO_USER_DISCOVERY must be on or off, not auto"
    );
}

#[test]
fn keeps_the_defaults_without_a_profile_and_rejects_unknown_ones() {
    let c = load(&base()).unwrap();
    assert_eq!(c.user_discovery, UserDiscovery::Auto);
    assert_eq!(c.password_signup, Signup::Open);
    let mut h = hosted();
    h.insert("ENSYDO_PROFILE".into(), "prod".into());
    assert_eq!(err(&h), "ENSYDO_PROFILE must be hosted or unset: prod");
}

#[test]
fn trusts_the_current_and_the_previous_android_release_key_by_default() {
    let c = load(&base()).unwrap();
    assert_eq!(
        c.android_cert_fingerprints.first().unwrap(),
        RELEASE_CERT_SHA256
    );
    assert!(c.android_cert_fingerprints[1].starts_with("58:A7:B1:"));
    let c = load(&plus(&[("ENSYDO_ANDROID_CERT_SHA256", "ab:cd")])).unwrap();
    assert_eq!(c.android_cert_fingerprints, vec!["AB:CD".to_string()]);
}

#[test]
fn rejects_invalid_urls() {
    let e = env(&[
        ("DATABASE_URL", "x"),
        ("ENSYDO_DATA_KEY", TEST_DATA_KEY),
        ("ENSYDO_APP_URL", "nope"),
    ]);
    assert!(err(&e).contains("APP_URL is not a valid URL"));
    assert_eq!(err(&e), "ENSYDO_APP_URL is not a valid URL: nope");
}

#[test]
fn reads_who_may_sign_up_email_proofs_and_attachments() {
    assert_eq!(load(&base()).unwrap().password_signup, Signup::Open);
    let c = load(&plus(&[("ENSYDO_PASSWORD_SIGNUP", "invite")])).unwrap();
    assert_eq!(c.password_signup, Signup::Invite);
    assert!(
        err(&plus(&[("ENSYDO_PASSWORD_SIGNUP", "closed")]))
            .contains("ENSYDO_PASSWORD_SIGNUP must be open or invite")
    );
    assert_eq!(load(&base()).unwrap().user_discovery, UserDiscovery::Auto);
    let c = load(&plus(&[
        ("ENSYDO_USER_DISCOVERY", "OFF"),
        ("ENSYDO_SMTP_HOST", "mail.test"),
        ("ENSYDO_SMTP_FROM", "a@example.test"),
    ]))
    .unwrap();
    assert_eq!(c.user_discovery, UserDiscovery::Off);
    assert!(err(&plus(&[("ENSYDO_USER_DISCOVERY", "off")])).contains("needs SMTP"));
    let c = load(&plus(&[("ENSYDO_AUTH_MAILS_PER_HOUR", "1000")])).unwrap();
    assert_eq!(c.auth_mails_per_hour, Some(1000));
    assert!(
        err(&plus(&[("ENSYDO_AUTH_MAILS_PER_HOUR", "0")]))
            .contains("ENSYDO_AUTH_MAILS_PER_HOUR must be a whole number")
    );
    assert!(
        err(&plus(&[("ENSYDO_USER_DISCOVERY", "maybe")]))
            .contains("ENSYDO_USER_DISCOVERY must be auto, on or off")
    );
    assert!(load(&base()).unwrap().emails_verified);
    let m = err(&plus(&[("ENSYDO_EMAILS_VERIFIED", "false")]));
    assert!(
        m.contains("EMAILS_VERIFIED=false ") && m.contains("needs SMTP"),
        "{m}"
    );
    let c = load(&plus(&[
        ("ENSYDO_EMAILS_VERIFIED", "false"),
        ("ENSYDO_SMTP_HOST", "mail.example"),
        ("ENSYDO_SMTP_FROM", "a@example.test"),
    ]))
    .unwrap();
    assert!(!c.emails_verified);

    let files = [("ENSYDO_FILES_DIR", "/data/files")];
    assert!(load(&plus(&files)).unwrap().files.unwrap().s3.is_none());
    assert!(err(&plus(&[files[0], ("ENSYDO_FILES_S3_BUCKET", "b")])).contains("FILES_S3_ENDPOINT"));
    let c = load(&plus(&[
        files[0],
        ("ENSYDO_FILES_S3_ENDPOINT", "https://s3.example"),
        ("ENSYDO_FILES_S3_BUCKET", "b"),
        ("ENSYDO_FILES_S3_ACCESS_KEY_ID", "k"),
        ("ENSYDO_FILES_S3_SECRET_ACCESS_KEY", "s"),
        ("ENSYDO_FILES_S3_SESSION_TOKEN", " t "),
    ]))
    .unwrap();
    let s3 = c.files.unwrap().s3.unwrap();
    assert_eq!(s3.bucket, "b");
    assert_eq!(s3.region, "auto");
    assert_eq!(s3.endpoint, Url::parse("https://s3.example").unwrap());
    assert_eq!(s3.session_token.as_deref(), Some("t"));
    assert!(err(&plus(&[("ENSYDO_MIGRATE_ON_START", "maybe")])).contains("true or false"));
}

#[test]
fn logs_the_android_app_in_through_an_app_link_on_the_host_its_manifest_verifies() {
    let b = |url: &str, more: &[(&str, &str)]| {
        let mut e = env(&[
            ("DATABASE_URL", "x"),
            ("ENSYDO_DATA_KEY", TEST_DATA_KEY),
            ("ENSYDO_APP_URL", url),
        ]);
        e.extend(env(more));
        load(&e).unwrap()
    };
    assert!(b("https://app.ensydo.com", &[]).app_link_login);
    assert!(!b("https://ensydo.example", &[]).app_link_login);
    assert!(
        !b(
            "https://app.ensydo.com",
            &[("ENSYDO_ANDROID_APP_LINK_LOGIN", "false")]
        )
        .app_link_login
    );
}

#[test]
fn points_the_android_app_to_google_play_on_app_ensydo_com_only_unless_set() {
    let b = |url: &str, more: &[(&str, &str)]| {
        let mut e = env(&[
            ("DATABASE_URL", "x"),
            ("ENSYDO_DATA_KEY", TEST_DATA_KEY),
            ("ENSYDO_APP_URL", url),
        ]);
        e.extend(env(more));
        load(&e).unwrap()
    };
    assert!(b("https://app.ensydo.com", &[]).android_play);
    assert!(!b("https://ensydo.example", &[]).android_play);
    assert!(b("https://ensydo.example", &[("ENSYDO_ANDROID_PLAY", "true")]).android_play);
}

#[test]
fn ignores_the_removed_single_sign_on_settings_and_names_them_at_startup() {
    let old = plus(&[
        ("ENSYDO_OIDC_ISSUER", "https://id.example"),
        ("ENSYDO_OIDC_CLIENT_ID", "c"),
        ("ENSYDO_OIDC_2_ISSUER", "https://other.example"),
        ("ENSYDO_PASSWORD_LOGIN", "false"),
        ("ENSYDO_COOKIE_SECRET", "s"),
        ("ENSYDO_OIDC_NAME", ""),
    ]);
    let config = load(&old).unwrap();
    assert_eq!(
        format!("{config:?}"),
        format!("{:?}", load(&base()).unwrap())
    );
    let warnings = config_warnings(&config, &old);
    // TS lists them in insertion order; a BTreeMap has them in key order.
    assert_eq!(warnings.len(), 1);
    assert_eq!(
        warnings.first().unwrap(),
        "ENSYDO_COOKIE_SECRET, ENSYDO_OIDC_2_ISSUER, ENSYDO_OIDC_CLIENT_ID, ENSYDO_OIDC_ISSUER, ENSYDO_PASSWORD_LOGIN: ignored. Single sign-on was removed (2026-11-26); people sign in with email and password, and passkeys"
    );
    let b = base();
    assert!(config_warnings(&load(&b).unwrap(), &b).is_empty());
}

#[test]
fn reads_smtp_from_separate_variables_or_from_smtp_url() {
    assert!(load(&base()).unwrap().mail.is_none());
    let m = mail_of(&[
        ("ENSYDO_SMTP_HOST", "mail.example.com"),
        ("ENSYDO_SMTP_USERNAME", "ensydo"),
        ("ENSYDO_SMTP_PASSWORD", "secret"),
        ("ENSYDO_SMTP_FROM", "ensydo@example.com"),
    ]);
    assert_eq!(
        m,
        MailConfig {
            transport: MailTransport::Smtp {
                host: "mail.example.com".into(),
                port: 587,
                secure: false,
                require_tls: true,
                ignore_tls: false,
                auth: Some(MailAuth {
                    user: "ensydo".into(),
                    pass: "secret".into()
                }),
            },
            from: "\"Ensydo\" <ensydo@example.com>".into(),
            reply_to: None,
        }
    );
    let m = mail_of(&[
        ("ENSYDO_SMTP_HOST", "mail.example.com"),
        ("ENSYDO_SMTP_SECURITY", "TLS"),
        ("ENSYDO_SMTP_FROM", "a@example.com"),
        ("ENSYDO_SMTP_FROM_NAME", "My \"ensydo\""),
    ]);
    assert_eq!(m.from, "\"My ensydo\" <a@example.com>");
    assert!(matches!(
        m.transport,
        MailTransport::Smtp {
            port: 465,
            secure: true,
            require_tls: false,
            ..
        }
    ));
    let m = mail_of(&[
        ("ENSYDO_SMTP_HOST", "h"),
        ("ENSYDO_SMTP_SECURITY", "off"),
        ("ENSYDO_SMTP_PORT", "2525"),
        ("ENSYDO_SMTP_FROM", "a@b"),
    ]);
    assert!(matches!(
        m.transport,
        MailTransport::Smtp {
            port: 2525,
            ignore_tls: true,
            ..
        }
    ));
    assert!(err(&plus(&[("ENSYDO_SMTP_HOST", "h")])).contains("SMTP_FROM is required"));
    assert!(
        err(&plus(&[
            ("ENSYDO_SMTP_HOST", "h"),
            ("ENSYDO_SMTP_FROM", "a@b"),
            ("ENSYDO_SMTP_SECURITY", "ssl"),
        ]))
        .contains("SMTP_SECURITY")
    );
    let m = mail_of(&[
        ("ENSYDO_SMTP_URL", "smtps://u:p@h"),
        ("ENSYDO_SMTP_FROM", "a@b"),
    ]);
    assert_eq!(
        m,
        MailConfig {
            transport: MailTransport::Url("smtps://u:p@h".into()),
            from: "\"Ensydo\" <a@b>".into(),
            reply_to: None,
        }
    );
    assert_eq!(
        err(&plus(&[("ENSYDO_SMTP_URL", "smtps://u:p@h")])),
        "ENSYDO_SMTP_FROM is required with ENSYDO_SMTP_URL"
    );
    let m = mail_of(&[
        ("ENSYDO_SMTP_HOST", "h"),
        ("ENSYDO_SMTP_FROM", "notify@mail.example.com"),
        ("ENSYDO_SMTP_REPLY_TO", " support@example.com "),
    ]);
    assert_eq!(m.reply_to.as_deref(), Some("support@example.com"));
    let m = mail_of(&[
        ("ENSYDO_SMTP_URL", "smtps://u:p@h"),
        ("ENSYDO_SMTP_FROM", "a@b"),
        ("ENSYDO_SMTP_REPLY_TO", "support@example.com"),
    ]);
    assert_eq!(m.reply_to.as_deref(), Some("support@example.com"));
    for bad in [
        "support",
        "a@b, c@d",
        "Support <s@example.com>",
        "a@b\nBcc: x@y",
    ] {
        assert!(
            err(&plus(&[
                ("ENSYDO_SMTP_HOST", "h"),
                ("ENSYDO_SMTP_FROM", "a@b"),
                ("ENSYDO_SMTP_REPLY_TO", bad),
            ]))
            .contains("SMTP_REPLY_TO is not one email address"),
            "{bad}"
        );
    }
}

#[test]
fn smtp_password_needs_a_username_and_secrets_are_not_debug_printed() {
    assert_eq!(
        err(&plus(&[
            ("ENSYDO_SMTP_HOST", "h"),
            ("ENSYDO_SMTP_FROM", "a@b"),
            ("ENSYDO_SMTP_PASSWORD", "p"),
        ])),
        "ENSYDO_SMTP_PASSWORD needs ENSYDO_SMTP_USERNAME"
    );
    let c = load(&plus(&[
        ("DATABASE_URL", "postgres://u:hunter2@h/db"),
        ("ENSYDO_SMTP_HOST", "h"),
        ("ENSYDO_SMTP_USERNAME", "u"),
        ("ENSYDO_SMTP_PASSWORD", "hunter2"),
        ("ENSYDO_SMTP_FROM", "a@b"),
        (
            "ENSYDO_SETUP_TOKEN",
            "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ",
        ),
    ]))
    .unwrap();
    let shown = format!("{c:?}");
    assert!(
        !shown.contains("hunter2")
            && !shown.contains("abcdefghij")
            && !shown.contains(TEST_DATA_KEY)
    );
}

#[test]
fn reads_the_fcm_service_account_from_the_variable_or_a_file() {
    assert!(load(&base()).unwrap().fcm.is_none());
    let key =
        r#"{"project_id":"ensydo-app","client_email":"a@b.iam","private_key":"PEM","other":1}"#;
    let c = load(&plus(&[("ENSYDO_FCM_SERVICE_ACCOUNT", key)])).unwrap();
    assert_eq!(
        c.fcm.unwrap(),
        FcmConfig {
            project_id: "ensydo-app".into(),
            credentials: ServiceCredentials {
                client_email: "a@b.iam".into(),
                private_key: "PEM".into()
            },
        }
    );
    assert!(err(&plus(&[("ENSYDO_FCM_SERVICE_ACCOUNT", "{")])).contains("not JSON"));
    assert!(
        err(&plus(&[(
            "ENSYDO_FCM_SERVICE_ACCOUNT",
            "{\"project_id\":\"p\"}"
        )]))
        .contains("client_email")
    );
    assert!(
        err(&plus(&[(
            "ENSYDO_FCM_SERVICE_ACCOUNT_FILE",
            "/nonexistent/key.json"
        )]))
        .contains("can't be read")
    );
    let reader = |p: &str| {
        assert_eq!(p, "/k.json");
        Ok(key.to_string())
    };
    let c = load_config(
        &plus(&[("ENSYDO_FCM_SERVICE_ACCOUNT_FILE", "/k.json")]),
        &reader,
    )
    .unwrap();
    assert_eq!(c.fcm.unwrap().project_id, "ensydo-app");
}

#[test]
fn reads_the_settings_with_the_prefix_only() {
    assert!(
        err(&env(&[("ENSYDO_APP_URL", "https://x")]))
            .contains("Missing required environment variables: DATABASE_URL")
    );
    let both = env(&[
        ("DATABASE_URL", "x"),
        ("ENSYDO_DATA_KEY", TEST_DATA_KEY),
        ("ENSYDO_APP_URL", "https://new"),
        ("APP_URL", "https://old"),
    ]);
    assert_eq!(load(&both).unwrap().app_url.as_str(), "https://new/");
    assert!(
        err(&env(&[
            ("DATABASE_URL", "x"),
            ("ENSYDO_DATA_KEY", TEST_DATA_KEY),
            ("APP_URL", "https://old")
        ]))
        .contains("Missing required environment variables: ENSYDO_APP_URL")
    );
    let mut old = both.clone();
    old.extend(env(&[("SMTP_HOST", "h"), ("SMTP_FROM", "a@b")]));
    assert!(load(&old).unwrap().mail.is_none());
    assert_eq!(
        app_env(&env(&[("PORT", "1"), ("ENSYDO_PORT", "2")]))["PORT"],
        "1"
    );
    assert!(!app_env(&env(&[("VERSION", "1.0")])).contains_key("VERSION"));
    assert_eq!(
        with_env_names("FILES_S3_BUCKET and SMTP_HOST, not ENSYDO_APP_URL"),
        "ENSYDO_FILES_S3_BUCKET and ENSYDO_SMTP_HOST, not ENSYDO_APP_URL"
    );
}

#[test]
fn js_number_semantics() {
    assert!(js::number("").abs() < f64::EPSILON);
    assert!((js::number(" 5 ") - 5.0).abs() < f64::EPSILON);
    assert!(js::number("5x").is_nan());
    assert!((js::number("0x10") - 16.0).abs() < f64::EPSILON);
    assert!(js::number("inf").is_nan() && js::number("1_0").is_nan());
    assert!(js::number("Infinity").is_infinite());
    assert!(js::is_integer(js::number("1e3")) && !js::is_integer(js::number("1.5")));
    assert!(js::number(".5") > 0.4 && js::number("5.") > 4.0);
    // PORT=""  is 0: invalid.
    assert_eq!(err(&plus(&[("PORT", "")])), "PORT is invalid: ");
    assert_eq!(err(&plus(&[("PORT", "70000")])), "PORT is invalid: 70000");
    assert_eq!(load(&plus(&[("PORT", " 8080 ")])).unwrap().port, 8080);
    assert_eq!(load(&base()).unwrap().port, 8787);
}

#[test]
fn vapid_pem_data_key_and_setup_token() {
    let c = load(&base()).unwrap();
    assert_eq!(c.vapid_subject, "https://x");
    assert!(config_warnings(&c, &base()).is_empty());
    let http = plus(&[("ENSYDO_APP_URL", "http://example.test:8080")]);
    let c = load(&http).unwrap();
    assert_eq!(c.vapid_subject, "http://example.test:8080");
    assert_eq!(
        config_warnings(&c, &http),
        vec!["ENSYDO_APP_URL is http://, so push services refuse reminders (VAPID subject http://example.test:8080); set ENSYDO_VAPID_SUBJECT=mailto:you@example.com".to_string()]
    );
    assert!(
        err(&plus(&[("ENSYDO_VAPID_SUBJECT", "http://x")]))
            .contains("ENSYDO_VAPID_SUBJECT must be a mailto: or https: URL: http://x")
    );
    let mut no_key = base();
    no_key.remove("ENSYDO_DATA_KEY");
    assert!(
        err(&no_key)
            .starts_with("ENSYDO_DATA_KEY is not set: make one with `openssl rand -base64 32`")
    );
    assert!(
        err(&plus(&[("ENSYDO_DATA_KEY", "!!")]))
            .starts_with("ENSYDO_DATA_KEY is not base64: make one")
    );
    assert!(
        err(&plus(&[("ENSYDO_SETUP_TOKEN", "short")]))
            .starts_with("ENSYDO_SETUP_TOKEN must be 32 random bytes")
    );
    assert!(
        err(&plus(&[("ENSYDO_DATABASE_CA", "nope")]))
            .starts_with("ENSYDO_DATABASE_CA must be a PEM certificate")
    );
    let pem = "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----";
    assert_eq!(
        load(&plus(&[("ENSYDO_DATABASE_CA", pem)]))
            .unwrap()
            .database_ca
            .as_deref(),
        Some(pem)
    );
}

#[test]
fn billing_trial_and_support() {
    let c = load(&base()).unwrap();
    assert!(c.billing.is_none());
    assert_eq!(c.donate.unwrap().url, DEFAULT_SUPPORT_URL);
    assert!(
        load(&plus(&[("ENSYDO_SUPPORT", "off")]))
            .unwrap()
            .donate
            .is_none()
    );
    assert_eq!(
        err(&plus(&[("ENSYDO_BILLING", "x")])),
        "ENSYDO_BILLING must be off, sandbox, skip or creem: x"
    );
    assert_eq!(
        err(&plus(&[
            ("ENSYDO_BILLING", "skip"),
            ("ENSYDO_APP_URL", "https://app.ensydo.com")
        ])),
        "BILLING=skip gives plans without payment: never on app.ensydo.com"
            .replace("BILLING", "ENSYDO_BILLING")
    );
    let c = load(&plus(&[
        ("ENSYDO_BILLING", "sandbox"),
        ("ENSYDO_FILES_DIR", "/f"),
    ]))
    .unwrap();
    let b = c.billing.unwrap();
    assert_eq!(b.prices.len(), 2);
    assert_eq!(b.prices.first().unwrap().currency, "EUR");
    assert_eq!(
        b.trial,
        TrialConfig {
            days: 14,
            keep_days: 7,
            files_bytes: 250 * 1024 * 1024,
            daily_cap: 0
        }
    );
    assert_eq!(c.files.unwrap().trial_quota_bytes, Some(250 * 1024 * 1024));
    assert!(c.donate.is_none());
    assert_eq!(
        err(&plus(&[
            ("ENSYDO_BILLING", "sandbox"),
            ("ENSYDO_TRIAL_DAYS", "1.5")
        ])),
        "ENSYDO_TRIAL_DAYS must be a whole number, 0 or more: 1.5"
    );
    assert_eq!(
        err(&plus(&[
            ("ENSYDO_BILLING", "sandbox"),
            ("ENSYDO_BILLING_PRICES", "week:4:EUR")
        ])),
        "ENSYDO_BILLING_PRICES: \"week:4:EUR\" isn't month|year:<amount>:<currency>"
    );
    assert_eq!(
        err(&plus(&[("ENSYDO_BILLING", "creem")])),
        "BILLING=creem needs CREEM_API_KEY and CREEM_WEBHOOK_SECRET"
            .replace("BILLING", "ENSYDO_BILLING")
            .replace("CREEM_API_KEY", "ENSYDO_CREEM_API_KEY")
            .replace("CREEM_WEBHOOK", "ENSYDO_CREEM_WEBHOOK")
    );
    let c = load(&plus(&[
        ("ENSYDO_BILLING", "creem"),
        ("ENSYDO_CREEM_API_KEY", "creem_test_k"),
        ("ENSYDO_CREEM_WEBHOOK_SECRET", "w"),
        ("ENSYDO_CREEM_PRODUCTS", "month:prod_a,year:prod_b"),
    ]))
    .unwrap();
    let creem = c.billing.unwrap().creem.unwrap();
    assert_eq!(creem.api_base.as_str(), "https://test-api.creem.io/");
    assert_eq!(creem.products[&PriceId::Year], "prod_b");
    assert!(!format!("{creem:?}").contains("creem_test_k"));
}

#[test]
fn telemetry_downloads_models_and_proxies() {
    let c = load(&plus(&[
        ("OTEL_EXPORTER_OTLP_ENDPOINT", "https://otel.example/"),
        ("OTEL_EXPORTER_OTLP_LOGS_ENDPOINT", "https://logs.example/x"),
        ("OTEL_EXPORTER_OTLP_HEADERS", "a=b%20c, bad,=x"),
    ]))
    .unwrap();
    let t = c.telemetry.unwrap();
    assert_eq!(
        t.endpoints.traces.as_deref(),
        Some("https://otel.example/v1/traces")
    );
    assert_eq!(t.endpoints.logs.as_deref(), Some("https://logs.example/x"));
    assert_eq!(
        t.headers,
        BTreeMap::from([("a".to_string(), "b c".to_string())])
    );
    assert_eq!(t.service_name, "ensydo");
    assert!(
        load(&plus(&[
            ("OTEL_SDK_DISABLED", "true"),
            ("OTEL_EXPORTER_OTLP_ENDPOINT", "nope")
        ]))
        .unwrap()
        .telemetry
        .is_none()
    );
    assert_eq!(
        err(&plus(&[("OTEL_EXPORTER_OTLP_ENDPOINT", "nope")])),
        "OTEL_EXPORTER_OTLP_ENDPOINT is not a valid URL: nope"
    );
    assert_eq!(
        err(&plus(&[("ENSYDO_MODEL_URL", "ftp://x")])),
        "ENSYDO_MODEL_URL is not an http(s) URL: ftp://x"
    );
    assert_eq!(
        err(&plus(&[("ENSYDO_DOWNLOADS_S3_BUCKET", "b")])),
        "Missing for the downloads bucket: ENSYDO_DOWNLOADS_S3_ENDPOINT, ENSYDO_DOWNLOADS_S3_ACCESS_KEY_ID, ENSYDO_DOWNLOADS_S3_SECRET_ACCESS_KEY"
    );
    assert_eq!(
        err(&plus(&[("ENSYDO_PROXY_ONLY", "true")])),
        "ENSYDO_PROXY_ONLY needs ENSYDO_TRUSTED_PROXIES (the reverse proxy)"
    );
    assert_eq!(
        err(&plus(&[("ENSYDO_TRUSTED_PROXIES", "10.0.0.0/33")])),
        "ENSYDO_TRUSTED_PROXIES: not an address or network: 10.0.0.0/33"
    );
    let c = load(&plus(&[
        ("ENSYDO_TRUSTED_PROXIES", "10.0.0.0/8"),
        ("ENSYDO_PROXY_ONLY", "yes"),
    ]))
    .unwrap();
    assert!(c.trusted_proxies.is_some() && c.proxy_only);
    assert!(load(&base()).unwrap().android_releases.is_some());
    assert!(
        load(&plus(&[("ENSYDO_ANDROID_RELEASES", "off")]))
            .unwrap()
            .android_releases
            .is_none()
    );
    assert!(
        err(&plus(&[(
            "ENSYDO_ANDROID_RELEASES",
            "https://github.com/a"
        )]))
        .starts_with("ENSYDO_ANDROID_RELEASES must be a GitHub repo's web URL")
    );
    assert!(
        load(&plus(&[(
            "ENSYDO_ANDROID_RELEASES",
            "https://github.com/a/b.git"
        )]))
        .is_ok()
    );
    assert_eq!(
        err(&plus(&[
            ("ENSYDO_FILES_DIR", "/f"),
            ("ENSYDO_MAX_FILE_MB", "")
        ])),
        "ENSYDO_MAX_FILE_MB must be a positive number: "
    );
}

#[test]
fn files_limits_need_files_dir() {
    let c = load(&plus(&[
        ("ENSYDO_FILES_DIR", "/f"),
        ("ENSYDO_MAX_FILE_MB", "1.5"),
    ]))
    .unwrap();
    let f = c.files.unwrap();
    assert_eq!(f.max_file_bytes, 1_572_864);
    assert_eq!(f.quota_bytes, 1024 * 1024 * 1024);
    assert!(load_files_config(&base()).unwrap().is_none());
    assert!(
        load_files_config(&env(&[("ENSYDO_FILES_DIR", "/f")]))
            .unwrap()
            .is_some()
    );
}

// env-reference.test.ts

fn quoted(text: &str) -> Vec<&str> {
    text.split('\'').skip(1).step_by(2).collect()
}

fn between<'a>(text: &'a str, from: &str, to: &str) -> &'a str {
    let rest = text.split_once(from).unwrap().1;
    rest.split_once(to).unwrap().0
}

fn documented() -> Vec<String> {
    ENV_REFERENCE_TS
        .split("names: [")
        .skip(1)
        .flat_map(|chunk| quoted(chunk.split_once(']').unwrap().0))
        .map(str::to_string)
        .collect()
}

#[test]
fn app_settings_match_env_ts() {
    let ts: Vec<&str> = quoted(between(ENV_TS, "APP_SETTINGS = [", "] as const"));
    assert_eq!(ts, APP_SETTINGS);
    let hosted: Vec<&str> = quoted(between(ENV_TS, "HOSTED_REQUIRED = [", "] as const"));
    assert_eq!(hosted, HOSTED_REQUIRED);
}

#[test]
fn documents_every_setting_the_server_reads() {
    let internal: Vec<&str> = quoted(between(
        ENV_REFERENCE_TS,
        "INTERNAL_SETTINGS = [",
        "] as const",
    ));
    assert_eq!(internal, ["STATIC_DIR", "VERSION", "BUILD"]);
    let documented = documented();
    let missing: Vec<&str> = APP_SETTINGS
        .iter()
        .copied()
        .filter(|s| !internal.contains(s))
        .filter(|s| !documented.contains(&env_name(s)))
        .collect();
    assert!(missing.is_empty(), "undocumented: {missing:?}");
    assert!(ENV_REFERENCE_TS.contains("'ENSYDO_APP_URL'"));
}

#[test]
fn documents_only_variables_that_exist() {
    let known = |name: &str| {
        matches!(name, "DATABASE_URL" | "PORT" | "HOST" | "TZ")
            || name
                .strip_prefix("OTEL_")
                .is_some_and(|r| r.chars().all(|c| c.is_ascii_uppercase() || c == '_'))
            || APP_SETTINGS.iter().any(|s| env_name(s) == name)
    };
    let unknown: Vec<String> = documented().into_iter().filter(|n| !known(n)).collect();
    assert!(unknown.is_empty(), "{unknown:?}");
}

// Every env var the TS server reads, the Rust server reads too (with the same meaning: the
// settings' tests above check that part).

/// The unprefixed variables the Rust server reads (`config.rs`, `admin_cli.rs`): the rest are
/// APP_SETTINGS, read as `ENSYDO_<name>`.
const RUST_UNPREFIXED: &[&str] = &[
    "DATABASE_URL",
    "PORT",
    "HOST",
    "OTEL_SDK_DISABLED",
    "OTEL_EXPORTER_OTLP_ENDPOINT",
    "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
    "OTEL_EXPORTER_OTLP_LOGS_ENDPOINT",
    "OTEL_EXPORTER_OTLP_METRICS_ENDPOINT",
    "OTEL_EXPORTER_OTLP_HEADERS",
    "OTEL_SERVICE_NAME",
];

/// Names the TS server's runtime reads that have no Rust counterpart, with why.
const TS_RUNTIME_ONLY: &[(&str, &str)] = &[
    (
        "NODE_ENV",
        "Node and its libraries' production mode; a Rust release build has no such switch",
    ),
    (
        "TZ",
        "read by the C library (Node's and Rust's alike), not by the server's code",
    ),
];

/// All-caps string literals in env-reading TS files that aren't env names.
const NOT_ENV_NAMES: &[&str] = &["GET", "POST", "PUT", "DELETE", "SIGINT", "SIGTERM"];

/// The env names one TS source reads: `process.env.X`, `env.X`, `env['X']` (any receiver
/// named `env` or `raw`, e.g. `io.env`), `const { X } = env`, `appSetting('X')`, and, in a
/// file that reads the environment at all, its all-caps string literals (`flag('FEEDBACK')`,
/// `storeList(env, 'PLAY_PRODUCTS')`) and the names its templates build
/// (`` `FILES_S3_${n}` `` with `'ENDPOINT'`).
fn ts_env_reads(source: &str) -> Vec<String> {
    let pattern = |p: &str| fancy_regex::Regex::new(p).unwrap();
    let captures = |re: &fancy_regex::Regex, text: &str| -> Vec<String> {
        re.captures_iter(text)
            .map(|c| c.unwrap().get(1).unwrap().as_str().to_string())
            .collect()
    };
    let name = "[A-Z][A-Z0-9_]*";
    let mut names = captures(
        &pattern(&format!(
            r"(?<![A-Za-z0-9_$])(?:env|raw)\.({name})(?![A-Za-z0-9_$])"
        )),
        source,
    );
    names.extend(captures(
        &pattern(&format!(
            r#"(?<![A-Za-z0-9_$])(?:env|raw)\[['"]({name})['"]\]"#
        )),
        source,
    ));
    names.extend(captures(
        &pattern(&format!(
            r#"(?<![A-Za-z0-9_$])appSetting\(['"]({name})['"]\)"#
        )),
        source,
    ));
    for fields in captures(
        &pattern(r"\{([^}]*)\}[ \t\n]*=[ \t\n]*(?:process\.)?env(?![A-Za-z0-9_$])"),
        source,
    ) {
        names.extend(
            fields
                .split(',')
                .map(|f| f.split(':').next().unwrap().trim().to_string())
                .filter(|f| pattern(&format!("^{name}$")).is_match(f).unwrap()),
        );
    }
    let reads_env = ["process.env", "Env", "appSetting(", "ProcessEnv"]
        .iter()
        .any(|m| source.contains(m));
    if reads_env {
        let templates: Vec<(String, String)> = pattern(r"`([A-Z0-9_]*)\$\{[^}`]*\}([A-Z0-9_]*)`")
            .captures_iter(source)
            .map(|c| {
                let c = c.unwrap();
                (c[1].to_string(), c[2].to_string())
            })
            .collect();
        for literal in captures(&pattern(&format!(r#"['"]({name})['"]"#)), source) {
            if NOT_ENV_NAMES.contains(&literal.as_str()) {
                continue;
            }
            // A fragment a template completes (`'ENDPOINT'` for `FILES_S3_${n}`) stands for
            // each name the templates make of it.
            let made: Vec<String> = templates
                .iter()
                .filter(|(p, s)| !p.is_empty() || !s.is_empty())
                .map(|(p, s)| format!("{p}{literal}{s}"))
                .filter(|n| ts_name_known(n))
                .collect();
            if made.is_empty() {
                names.push(literal);
            } else {
                names.extend(made);
            }
        }
        // A template stands for the known names it can make
        // (`OTEL_EXPORTER_OTLP_${signal}_ENDPOINT`), and must make one.
        for (prefix, suffix) in templates {
            let made: Vec<&str> = APP_SETTINGS
                .iter()
                .chain(RUST_UNPREFIXED)
                .copied()
                .filter(|n| {
                    n.len() > prefix.len() + suffix.len()
                        && n.starts_with(&prefix)
                        && n.ends_with(&suffix)
                })
                .collect();
            if made.is_empty() {
                names.push(format!("{prefix}${{…}}{suffix}"));
            }
            names.extend(made.into_iter().map(str::to_string));
        }
    }
    names
}

/// Whether the Rust server reads `name` (a bare setting, `ENSYDO_<setting>` read raw, or one
/// of its unprefixed names), or it's a TS-runtime-only name.
fn ts_name_known(name: &str) -> bool {
    let setting = name.strip_prefix(ENV_PREFIX).unwrap_or(name);
    APP_SETTINGS.contains(&setting)
        || RUST_UNPREFIXED.contains(&name)
        || TS_RUNTIME_ONLY.iter().any(|(n, _)| *n == name)
}

#[expect(
    clippy::disallowed_methods,
    reason = "a test of the server (a shell) reading the TS server's sources"
)]
fn ts_sources(dir: &std::path::Path, out: &mut Vec<(String, String)>) {
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        let file = path.file_name().unwrap().to_string_lossy().into_owned();
        if path.is_dir() {
            ts_sources(&path, out);
        } else if file.ends_with(".ts") && !file.ends_with(".test.ts") && !file.ends_with(".d.ts") {
            out.push((
                path.display().to_string(),
                std::fs::read_to_string(&path).unwrap(),
            ));
        }
    }
}

#[test]
fn reads_every_env_var_the_ts_server_reads() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/server/src");
    let mut sources = Vec::new();
    ts_sources(&root, &mut sources);
    let mut read = BTreeSet::new();
    let mut unknown = BTreeMap::<String, BTreeSet<String>>::new();
    // env-reference.ts documents the variables (checked above); it reads none.
    sources.retain(|(path, _)| !path.ends_with("/env-reference.ts"));
    assert!(sources.len() > 50, "no TS sources at {}", root.display());
    for (path, source) in &sources {
        for name in ts_env_reads(source) {
            if !ts_name_known(&name) {
                unknown
                    .entry(name.clone())
                    .or_default()
                    .insert(path.clone());
            }
            read.insert(name);
        }
    }
    assert!(
        unknown.is_empty(),
        "the TS server reads env vars the Rust server doesn't (add them to APP_SETTINGS, \
         RUST_UNPREFIXED with the code that reads them, or TS_RUNTIME_ONLY with why): {unknown:?}"
    );
    // The extraction still sees each way TS reads one.
    for name in [
        "DATABASE_URL",
        "OTEL_SERVICE_NAME",
        "OTEL_SDK_DISABLED",
        "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
        "ENSYDO_LOG_FORMAT",
        "FILES_S3_SESSION_TOKEN",
        "DOWNLOADS_S3_ENDPOINT",
        "PLAY_PRODUCTS",
        "VERSION",
        "OPERATOR_EMAIL",
    ] {
        assert!(read.contains(name), "{name} not found in the TS sources");
    }
}

#[test]
fn finds_a_new_env_read_in_ts() {
    for source in [
        "const x = process.env.NEW_THING;",
        "const x = env['NEW_THING'];",
        "const { NEW_THING } = process.env;",
        "const x = appSetting('NEW_THING');",
        "export function f(env: Env) { return flag('NEW_THING', true); }",
        "export function f(env: Env) { return env[`NEW_${n}`]; }",
    ] {
        let names = ts_env_reads(source);
        assert!(
            names.iter().any(|n| !ts_name_known(n)),
            "{source}: {names:?}"
        );
    }
    assert!(
        ts_env_reads("const x = env.SMTP_HOST ?? process.env.PORT;")
            .iter()
            .all(|n| ts_name_known(n))
    );
}

#[test]
fn names_each_variable_once() {
    let all = documented();
    let set: BTreeSet<&String> = all.iter().collect();
    assert_eq!(all.len(), set.len());
}

#[test]
fn names_every_setting_profile_hosted_requires() {
    let profile = ENV_REFERENCE_TS.split_once("'ENSYDO_PROFILE'").unwrap().1;
    let missing: Vec<String> = HOSTED_REQUIRED
        .iter()
        .map(|n| env_name(n))
        .filter(|n| !profile.contains(&format!("`{n}`")))
        .collect();
    assert!(missing.is_empty(), "{missing:?}");
}
