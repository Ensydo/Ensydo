//! The Android app's licenses page lists this library's crates from a checked-in file
//! (apps/android/native/tokens/licenses.ts): this fails when they're no longer the ones built.

#![expect(
    clippy::disallowed_types,
    clippy::disallowed_methods,
    reason = "a test that runs `cargo tree` and reads the checked-in list; a panic fails it"
)]

use std::collections::BTreeSet;
use std::process::Command;

#[test]
fn the_android_licenses_list_the_crates_built_in() {
    let mut built = BTreeSet::new();
    // The release's ABIs (release.yml, `android-native`).
    for target in ["aarch64-linux-android", "x86_64-linux-android"] {
        let out = Command::new(env!("CARGO"))
            .current_dir(env!("CARGO_MANIFEST_DIR"))
            .args([
                "tree",
                "--locked",
                "-p",
                "ensydo-core-uniffi",
                "--target",
                target,
                // What the app ships: with search by meaning's runtime.
                "--features",
                "meaning",
            ])
            .args([
                "-e",
                "normal,no-proc-macro",
                "--prefix",
                "none",
                "-f",
                "{p}",
            ])
            .output()
            .expect("cargo tree runs");
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        for line in String::from_utf8(out.stdout).expect("UTF-8").lines() {
            let mut words = line.split(' ');
            if let (Some(name), Some(version)) = (words.next(), words.next())
                && !name.starts_with("ensydo-")
            {
                built.insert(format!("{name}@{}", version.trim_start_matches('v')));
            }
        }
    }
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../apps/android/native/app/src/main/res/raw/bundled_libraries.json"
    );
    let file = std::fs::read_to_string(path).expect("the checked-in list");
    let file: serde_json::Value = serde_json::from_str(&file).expect("JSON");
    let listed: BTreeSet<String> = file["libraries"]
        .as_array()
        .expect("libraries")
        .iter()
        .filter_map(|l| l["uniqueId"].as_str()?.strip_prefix("cargo:"))
        .map(str::to_owned)
        .collect();
    assert_eq!(
        listed, built,
        "run `pnpm licenses:android` and commit the file"
    );
}
