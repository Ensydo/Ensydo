#!/usr/bin/env bash
# Shows each guardrail firing (rust.yml `guardrails`, crates/AGENTS.md): a throwaway copy of the
# workspace's config gets one deliberate violation per rule, and this fails when a rule stays
# quiet. So a rule that's weakened by mistake (a lint level, clippy.toml, deny.toml) turns CI red.
set -euo pipefail
crates="$(cd "$(dirname "$0")/.." && pwd)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
summary='| guardrail | fires on |\n|---|---|\n'
failed=0

# expect <name> <what it fires on> <pattern the output must hold> <command…>: the command must fail
# and print the pattern.
expect() {
  local name=$1 on=$2 pattern=$3
  shift 3
  local out
  if out=$("$@" 2>&1); then
    echo "::error::guardrail '$name' didn't fire: the command passed"
    failed=1
  elif ! grep -qE -- "$pattern" <<<"$out"; then
    echo "::error::guardrail '$name' failed, but not with /$pattern/:"
    echo "$out" | tail -20
    failed=1
  else
    echo "fires: $name ($on)"
    summary+="| $name | $on |\n"
  fi
}

# A workspace with the real config and one crate, `canary`.
ws=$tmp/ws
mkdir -p "$ws/canary/src"
cp "$crates"/{clippy.toml,deny.toml,rustfmt.toml,rust-toolchain.toml} "$ws/"
sed 's/^members = .*/members = ["canary"]/' "$crates/Cargo.toml" >"$ws/Cargo.toml"
canary_toml() {
  cat >"$ws/canary/Cargo.toml" <<TOML
[package]
name = "canary"
version.workspace = true
edition.workspace = true
license = "${1:-AGPL-3.0-only}"
publish = false

[dependencies]
${2:-}

[lints]
workspace = true
TOML
}

# Lints: each module breaks one rule.
canary_toml
cat >"$ws/canary/src/lib.rs" <<'RS'
//! The guardrails' canary: every item breaks one rule.
#![allow(dead_code, reason = "items only exist to be linted")]

/// unsafe_code
pub fn unsafe_block(p: *const u8) -> u8 { unsafe { *p } }
/// unwrap_used
pub fn unwrap(x: Option<u8>) -> u8 { x.unwrap() }
/// expect_used
pub fn expect(x: Option<u8>) -> u8 { x.expect("x") }
/// panic
pub fn panics() { panic!("no") }
/// indexing_slicing
pub fn index(v: &[u8]) -> u8 { v[0] }
/// string_slice
pub fn slice(s: &str) -> &str { &s[..1] }
/// disallowed_methods: the clock
pub fn now() -> std::time::SystemTime { std::time::SystemTime::now() }
/// disallowed_types: random iteration order
pub fn map() -> std::collections::HashMap<u8, u8> { Default::default() }
/// disallowed_methods: IO
pub fn read() -> std::io::Result<Vec<u8>> { std::fs::read("x") }
/// print_stdout
pub fn print(secret: &str) { println!("{secret}") }
/// cast_possible_truncation
pub fn cast(n: u64) -> u8 { n as u8 }
#[allow(clippy::needless_return)]
/// allow_attributes
pub fn allowed() -> u8 { return 1 }
pub fn undocumented() {}
RS
expect unsafe_code "canary/src/lib.rs" 'usage of an .unsafe. block' \
  cargo clippy --quiet --manifest-path "$ws/Cargo.toml" -- -D warnings
for lint in clippy::unwrap_used clippy::expect_used clippy::panic clippy::indexing_slicing \
  clippy::string_slice clippy::disallowed_methods clippy::disallowed_types clippy::print_stdout \
  clippy::cast_possible_truncation clippy::allow_attributes missing_docs; do
  expect "$lint" "canary/src/lib.rs" "$lint" \
    cargo clippy --quiet --manifest-path "$ws/Cargo.toml" --all-targets -- -D warnings
done
expect "disallowed SystemTime::now" "the clock" "SystemTime::now" \
  cargo clippy --quiet --manifest-path "$ws/Cargo.toml" -- -D warnings
expect "disallowed HashMap" "a HashMap" "std::collections::HashMap" \
  cargo clippy --quiet --manifest-path "$ws/Cargo.toml" -- -D warnings
expect "disallowed std::fs" "a file read" "std::fs::read" \
  cargo clippy --quiet --manifest-path "$ws/Cargo.toml" -- -D warnings

# rustfmt: the file above isn't formatted.
expect rustfmt "canary/src/lib.rs" "Diff in" cargo fmt --manifest-path "$ws/Cargo.toml" --check

# cargo-deny: a banned crate, a license that isn't AGPL-compatible, a git dependency.
printf '//! The canary.\n' >"$ws/canary/src/lib.rs"
git -c init.defaultBranch=main init -q "$tmp/gitdep"
mkdir -p "$tmp/gitdep/src"
printf '[package]\nname = "gitdep"\nversion = "0.1.0"\nedition = "2024"\nlicense = "MIT"\n' >"$tmp/gitdep/Cargo.toml"
printf '' >"$tmp/gitdep/src/lib.rs"
git -C "$tmp/gitdep" add -A
git -C "$tmp/gitdep" -c user.name=canary -c user.email=canary@example.invalid commit -qm canary
canary_toml "GPL-1.0-only" "tokio = \"1\"
gitdep = { git = \"file://$tmp/gitdep\" }"
cargo generate-lockfile --quiet --manifest-path "$ws/Cargo.toml"
expect "deny: bans" "tokio in the core" "banned.*tokio|tokio.*banned|crate 'tokio" \
  cargo deny --manifest-path "$ws/Cargo.toml" check bans
expect "deny: licenses" "GPL-1.0-only" "GPL-1.0-only" \
  cargo deny --manifest-path "$ws/Cargo.toml" check licenses
expect "deny: sources" "a git dependency" "git source|source.*not.*allow|unknown-git|allow-git" \
  cargo deny --manifest-path "$ws/Cargo.toml" check sources

# The fixtures: a copy of ensydo-types whose list fixture has its keys in another order.
mkdir -p "$tmp/types"
cp -r "$crates"/{Cargo.toml,Cargo.lock,clippy.toml,rust-toolchain.toml,ensydo-types} "$tmp/types/"
fixture="$tmp/types/ensydo-types/fixtures/json/payload.list-full.json"
sed -i 's/"name":"Work","inbox":false,/"inbox":false,"name":"Work",/' "$fixture"
expect "fixture parity" "a fixture TS wrote in another order" "payload.list-full.json" \
  cargo test --quiet --manifest-path "$tmp/types/Cargo.toml" --test fixtures every_fixture_comes_back_byte_for_byte

# The WASM size budget.
printf 'ensydo-types/size_probe 1000\n' >"$tmp/budget.txt"
expect "wasm size budget" "a budget of 1000 bytes" "over its budget" \
  env BUDGET_FILE="$tmp/budget.txt" "$crates/dev/wasm-size.sh"

if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  printf '### Guardrails firing\n\n%b' "$summary" >>"$GITHUB_STEP_SUMMARY"
fi
exit "$failed"
