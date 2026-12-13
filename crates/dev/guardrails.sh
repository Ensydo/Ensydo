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

# Lints and clippy.toml: each item breaks one rule. rand and getrandom are there for their entry
# points (clippy.toml lists them with allow-invalid, so a wrong path would pass unnoticed).
canary_toml "" 'rand = "0.9"
getrandom = "0.3"'
cat >"$ws/canary/src/lib.rs" <<'RS'
//! The guardrails' canary: every item breaks one rule.
#![allow(dead_code, reason = "items only exist to be linted")]
use std::collections::{HashMap, HashSet};
/// unsafe_code
pub fn unsafe_block(p: *const u8) -> u8 { unsafe { *p } }
/// unwrap_used
pub fn unwrap(x: Option<u8>) -> u8 { x.unwrap() }
/// expect_used
pub fn expect(x: Option<u8>) -> u8 { x.expect("x") }
/// panic
pub fn panics() { panic!("no") }
/// todo
pub fn todos() { todo!() }
/// unimplemented
pub fn unimplemented() { unimplemented!() }
/// unreachable
pub fn unreachables() { unreachable!() }
/// exit
pub fn exits() { std::process::exit(1) }
/// indexing_slicing
pub fn index(v: &[u8]) -> u8 { v[0] }
/// string_slice
pub fn slice(s: &str) -> &str { &s[..1] }
/// get_unwrap
pub fn get(v: &[u8]) -> u8 { *v.get(0).unwrap() }
/// unwrap_in_result
pub fn in_result(x: Result<u8, ()>) -> Result<u8, ()> {
    let n = x.expect("x");
    Ok(n)
}
/// panic_in_result_fn
pub fn panic_in_result() -> Result<u8, ()> { panic!("no") }
/// mem_forget
pub fn forget(v: Vec<u8>) { std::mem::forget(v) }
/// dbg_macro
pub fn dbgs(n: u8) -> u8 { dbg!(n) }
/// print_stdout
pub fn print(secret: &str) { println!("{secret}") }
/// print_stderr
pub fn eprint(secret: &str) { eprintln!("{secret}") }
/// cast_possible_truncation
pub fn truncation(n: u64) -> u8 { n as u8 }
/// cast_possible_wrap
pub fn wrap(n: u64) -> i64 { n as i64 }
/// cast_sign_loss
pub fn sign(n: i64) -> u64 { n as u64 }
/// cast_precision_loss
pub fn precision(n: u64) -> f64 { n as f64 }
/// float_cmp
pub fn same(a: f64, b: f64) -> bool { a == b }
/// lossy_float_literal
pub fn lossy() -> f32 { 16_777_217.0 }
#[allow(clippy::needless_return, reason = "breaks allow_attributes only")]
/// allow_attributes
pub fn allowed() -> u8 { return 1 }
#[expect(clippy::needless_return)]
/// allow_attributes_without_reason
pub fn reasonless() -> u8 { return 1 }
/// implicit_clone
pub fn implicit() -> Vec<u8> {
    let a = vec![1];
    a.to_vec()
}
/// manual_let_else
pub fn let_else(x: Option<u8>) -> Result<u8, ()> { let n = match x { Some(n) => n, None => return Err(()) }; Ok(n) }
/// needless_pass_by_value
pub fn by_value(v: Vec<u8>) -> usize { v.len() }
/// uninlined_format_args
pub fn format(n: u8) -> String { format!("{}", n) }
/// redundant_closure_for_method_calls
pub fn closure(v: &[String]) -> Vec<usize> { v.iter().map(|s| s.len()).collect() }
/// semicolon_if_nothing_returned
pub fn semicolon(v: &mut Vec<u8>) {
    v.clear()
}
/// unnested_or_patterns
pub fn or_patterns(x: Option<u8>) -> bool { matches!(x, Some(1) | Some(2)) }
/// clock: SystemTime::now
pub fn now() -> std::time::SystemTime { std::time::SystemTime::now() }
/// clock: Instant
pub fn instant() -> std::time::Instant { std::time::Instant::now() }
/// environment
pub fn env() -> Option<String> { std::env::var("X").ok() }
/// IO: std::fs
pub fn read() -> std::io::Result<Vec<u8>> { std::fs::read("x") }
/// IO: File
pub fn file() -> std::io::Result<std::fs::File> { std::fs::File::open("x") }
/// network
pub fn net() -> std::io::Result<std::net::TcpStream> { std::net::TcpStream::connect("x:1") }
/// processes
pub fn process() -> std::process::Command { std::process::Command::new("x") }
/// random iteration order
pub fn map() -> HashMap<u8, u8> { HashMap::new() }
/// random iteration order
pub fn set() -> HashSet<u8> { HashSet::new() }
/// randomness: rand
pub fn random() -> u8 { rand::Rng::random(&mut rand::rng()) }
/// randomness: getrandom
pub fn os_random() -> Result<(), getrandom::Error> { getrandom::fill(&mut [0u8; 4]) }
pub fn undocumented() {}
RS
clippy_out=$tmp/clippy.txt
cargo clippy --quiet --manifest-path "$ws/Cargo.toml" --all-targets -- -D warnings >"$clippy_out" 2>&1 || true
# found <name> <what> <pattern>: the canary's clippy run printed the pattern.
found() {
  expect "$1" "$2" "$3" sh -c "cat '$clippy_out'; false"
}
found unsafe_code "an unsafe block" 'usage of an .unsafe. block'
for lint in unwrap_used expect_used panic todo unimplemented unreachable exit indexing_slicing \
  string_slice get_unwrap unwrap_in_result panic_in_result_fn mem_forget dbg_macro print_stdout \
  print_stderr cast_possible_truncation cast_possible_wrap cast_sign_loss cast_precision_loss \
  float_cmp lossy_float_literal allow_attributes allow_attributes_without_reason implicit_clone \
  manual_let_else needless_pass_by_value uninlined_format_args redundant_closure_for_method_calls \
  semicolon_if_nothing_returned unnested_or_patterns; do
  # clippy's help link ends with the lint's name: no other lint's text matches.
  found "clippy::$lint" "canary/src/lib.rs" "index\\.html#$lint\$"
done
found missing_docs "an undocumented fn" 'missing documentation for a function'
for path in std::time::SystemTime::now std::time::Instant::now std::time::Instant std::env::var \
  std::fs::read std::fs::File std::net::TcpStream std::process::Command \
  std::collections::HashMap std::collections::HashSet rand::rng getrandom::fill; do
  found "disallowed $path" "clippy.toml" "disallowed (method|type) \`$path\`"
done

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
gitdep = { git = \"file://$tmp/gitdep\" }
time = \"=0.1.45\"
itoa = \"0.4\"
itoa1 = { package = \"itoa\", version = \"1\" }
cfg-if = \"*\""
cargo generate-lockfile --quiet --manifest-path "$ws/Cargo.toml"
expect "deny: bans" "tokio in the core" "banned.*tokio|tokio.*banned|crate 'tokio" \
  cargo deny --manifest-path "$ws/Cargo.toml" check bans
expect "deny: licenses" "GPL-1.0-only" "GPL-1.0-only" \
  cargo deny --manifest-path "$ws/Cargo.toml" check licenses
expect "deny: advisories" "time 0.1 (RUSTSEC-2020-0071)" "RUSTSEC-2020-0071" \
  cargo deny --manifest-path "$ws/Cargo.toml" check advisories
expect "deny: duplicates" "two versions of itoa" "found 2 duplicate entries for crate 'itoa'|duplicate.*itoa" \
  cargo deny --manifest-path "$ws/Cargo.toml" check bans
expect "deny: wildcards" 'a version of "*"' "wildcard" \
  cargo deny --manifest-path "$ws/Cargo.toml" check bans
expect "deny: sources" "a git dependency" "git source|source.*not.*allow|unknown-git|allow-git" \
  cargo deny --manifest-path "$ws/Cargo.toml" check sources

# The fixtures: a copy of ensydo-types whose list fixture has its keys in another order.
mkdir -p "$tmp/types"
cp -r "$crates"/{Cargo.toml,Cargo.lock,clippy.toml,rust-toolchain.toml,ensydo-types} "$tmp/types/"
# Only ensydo-types is copied, so the copy's workspace has only it.
sed 's/^members = .*/members = ["ensydo-types"]/' "$crates/Cargo.toml" >"$tmp/types/Cargo.toml"
fixture="$tmp/types/ensydo-types/fixtures/json/payload.list-full.json"
sed -i 's/"name":"Work","inbox":false,/"inbox":false,"name":"Work",/' "$fixture"
expect "fixture parity" "a fixture TS wrote in another order" "payload.list-full.json" \
  cargo test --quiet --manifest-path "$tmp/types/Cargo.toml" --test fixtures every_fixture_comes_back_byte_for_byte

# The WASM size budget.
printf 'ensydo-types/size_probe 1000\n' >"$tmp/budget.txt"
expect "wasm size budget" "a budget of 1000 bytes" "over its budget" \
  env BUDGET_FILE="$tmp/budget.txt" "$crates/dev/wasm-size.sh"

# Every crate's lib.rs forbids unsafe itself too (AGENTS.md), so a crate that drops
# `[lints] workspace = true` keeps the rule. The binding crates are the exceptions they name.
for lib in "$crates"/*/src/lib.rs; do
  if ! grep -q '^#!\[forbid(unsafe_code)\]' "$lib"; then
    echo "::error::${lib#"$crates"/} doesn't start with #![forbid(unsafe_code)]"
    failed=1
  fi
done

if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  printf '### Guardrails firing\n\n%b' "$summary" >>"$GITHUB_STEP_SUMMARY"
fi
exit "$failed"
