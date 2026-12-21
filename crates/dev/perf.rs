//! The performance guard's measurements (DR-3, zQK6zDIE), shared by the scale tests that feed
//! it (`ensydo-kernel` `view_scale`, `ensydo-core` `screens_scale`, `ensydo-core-uniffi`
//! `cold_start`; each has `#[path = "../../dev/perf.rs"] mod perf;`). Each measurement is a
//! time in µs and the bytes that cross the bridge to the shell for it, under a key
//! `<test>/<tasks>/<what>`. `PERF_SIZES=20000,100000` picks the account sizes; with `PERF_OUT`
//! set, each is appended to that file as a JSON line, which `crates/dev/perf-check.mjs`
//! compares with `crates/perf-baseline.json` (the nightly `perf.yml`). The test's crate allows
//! what it needs (the clock, the environment, files, printing).

use std::io::Write as _;

/// The account sizes to measure: `PERF_SIZES` (`20000,100000`), else `default`.
pub fn sizes(default: &[usize]) -> Vec<usize> {
    std::env::var("PERF_SIZES").map_or_else(
        |_| default.to_vec(),
        |s| s.split(',').filter_map(|n| n.trim().parse().ok()).collect(),
    )
}

/// Notes a measurement: printed, and appended to `PERF_OUT` when it's set.
pub fn note(test: &str, tasks: usize, what: &str, us: f64, bytes: usize) {
    let key = format!("{test}/{tasks}/{what}");
    println!("{key:<52} {us:>12.0} µs {bytes:>10} B");
    if let Ok(path) = std::env::var("PERF_OUT") {
        let line =
            serde_json::json!({ "key": key, "us": (us * 10.0).round() / 10.0, "bytes": bytes });
        let written = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .and_then(|mut file| writeln!(file, "{line}"));
        // (perf-check.mjs then finds it missing, and fails.)
        if let Err(e) = written {
            println!("PERF_OUT can't be written: {e}");
        }
    }
}
