//! Writes the bindings' module list: one `mod` per `<name>.rs` and `<name>/mod.rs` in `src/bind/`
//! (crates/docs/wasm-shim.md, "Module lists"), so a new binding is its file only, and slices that port
//! different modules don't touch the same lines. Each `mod` carries its absolute `#[path]` (an
//! `include!`d file's `mod` looks next to it), which lands in this crate's panic locations: the
//! builds that ship (`shim/build.sh --app`, `dev/cli-kernel.sh`) remap it to a relative path; the
//! kernel's list stays hand-written all the same.

fn main() {
    write_mod_list("src/bind", "bind_modules.rs");
}

const KEYWORDS: &[&str] = &[
    "as", "async", "await", "break", "const", "continue", "crate", "dyn", "else", "enum", "extern",
    "false", "fn", "for", "gen", "if", "impl", "in", "let", "loop", "match", "mod", "move", "mut",
    "pub", "ref", "return", "self", "static", "struct", "super", "trait", "true", "type", "unsafe",
    "use", "where", "while", "abstract", "become", "box", "do", "final", "macro", "override",
    "priv", "try", "typeof", "unsized", "virtual", "yield",
];

/// Writes `$OUT_DIR/<out>`: `mod <name>;` for every `<name>.rs` and `<name>/mod.rs` in `dir`
/// (relative to the crate), sorted, each with its path.
#[expect(
    clippy::disallowed_methods,
    reason = "a build script reads the crate's own source tree; the list is sorted"
)]
fn write_mod_list(dir: &str, out: &str) {
    use std::fmt::Write as _;
    let root = std::path::PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap_or_default());
    let src = root.join(dir);
    println!("cargo::rerun-if-changed={}", src.display());
    let mut mods: Vec<(String, std::path::PathBuf)> = Vec::new();
    for entry in std::fs::read_dir(&src).into_iter().flatten().flatten() {
        let path = entry.path();
        let Some(name) = path.file_stem().and_then(|s| s.to_str()).map(str::to_owned) else {
            continue;
        };
        let file = if path.is_dir() {
            path.join("mod.rs")
        } else if path.extension().is_some_and(|e| e == "rs") {
            path.clone()
        } else {
            continue;
        };
        if file.is_file() {
            mods.push((name, file));
        }
    }
    mods.sort();
    let mut text = String::new();
    for (name, file) in mods {
        let ident = if KEYWORDS.contains(&name.as_str()) {
            format!("r#{name}")
        } else {
            name
        };
        let _ = writeln!(
            text,
            "#[path = {:?}]\nmod {ident};",
            file.display().to_string()
        );
    }
    let out_dir = std::path::PathBuf::from(std::env::var("OUT_DIR").unwrap_or_default());
    if let Err(e) = std::fs::write(out_dir.join(out), text) {
        println!("cargo::error=writing the module list: {e}");
    }
}
