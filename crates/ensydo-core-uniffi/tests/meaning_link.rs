//! Search by meaning's runtime is ONNX Runtime linked statically into the core, from our own
//! build (rOhEQvBu; crates/dev/core-android.sh): never a library `ort` downloads
//! (`download-binaries`, which also brings an HTTP client) or one loaded at run time
//! (`load-dynamic`, `alternative-backend`: ort-sys then links nothing). This fails when either
//! is on in the build the app ships, or when `ort` isn't pinned exactly (it's a release candidate).

#![expect(
    clippy::disallowed_types,
    clippy::disallowed_methods,
    reason = "a test that runs `cargo tree` and reads the manifests; a panic fails it"
)]

use std::process::Command;

/// Features that would fetch or load ONNX Runtime instead of linking ours.
const NEVER: [&str; 6] = [
    "download-binaries",
    "load-dynamic",
    "alternative-backend",
    "disable-linking",
    "copy-dylibs",
    "preload-dylibs",
];

#[test]
fn ort_is_linked_from_our_build_with_nothing_fetched_or_loaded() {
    // The features `ort` and `ort-sys` are built with, in the app's build.
    for target in [
        "aarch64-linux-android",
        "armv7-linux-androideabi",
        "x86_64-linux-android",
    ] {
        let out = Command::new(env!("CARGO"))
            .current_dir(env!("CARGO_MANIFEST_DIR"))
            .args(["tree", "--locked", "-p", "ensydo-core-uniffi"])
            .args(["--features", "meaning", "--target", target])
            .args(["-e", "features", "-i", "ort-sys", "--prefix", "none"])
            .output()
            .expect("cargo tree runs");
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        let tree = String::from_utf8(out.stdout).expect("UTF-8");
        assert!(
            tree.contains("ort-sys"),
            "the meaning build has ort-sys:\n{tree}"
        );
        for f in NEVER {
            assert!(!tree.contains(&format!("\"{f}\"")), "{f} is on:\n{tree}");
        }
    }

    let workspace = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../Cargo.toml"))
        .expect("the workspace's manifest");
    let ort = workspace
        .lines()
        .find(|l| l.starts_with("ort = "))
        .expect("the workspace pins ort");
    assert!(
        ort.contains("version = \"=") && ort.contains("default-features = false"),
        "{ort}"
    );

    // Nothing that downloads at build time is in the lock at all.
    let lock = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../Cargo.lock"))
        .expect("the lock");
    for name in ["ureq", "lzma-rust2", "reqwest"] {
        assert!(
            !lock.contains(&format!("name = \"{name}\"")),
            "{name} is in Cargo.lock"
        );
    }
}
