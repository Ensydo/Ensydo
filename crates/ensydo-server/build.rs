//! Embeds `apps/server/migrations/*.sql` into the binary (`db::MIGRATIONS`), so the server needs
//! no migrations directory at run time (db.ts reads it from disk with `readdir`).
#![expect(
    clippy::disallowed_methods,
    reason = "a build script reads the migrations directory and the environment"
)]

use std::error::Error;
use std::fmt::Write as _;
use std::path::PathBuf;

/// `/^\d+_.*\.sql$/` (db.ts `migrationFiles`).
fn is_migration(name: &str) -> bool {
    let digits = name.chars().take_while(char::is_ascii_digit).count();
    digits > 0
        && name.get(digits..).is_some_and(|rest| {
            rest.starts_with('_') && rest.ends_with(".sql") && !rest.contains('\n')
        })
}

/// The generated module's text.
fn generate(manifest_dir: &str) -> Result<String, Box<dyn Error>> {
    let dir = PathBuf::from(manifest_dir).join("../../apps/server/migrations");
    println!("cargo:rerun-if-changed={}", dir.display());
    let mut names = Vec::new();
    for entry in std::fs::read_dir(&dir)? {
        let name = entry?.file_name();
        if let Some(name) = name.to_str().filter(|n| is_migration(n)) {
            names.push(name.to_owned());
        }
    }
    // JS `.sort()` compares UTF-16 code units; for ASCII names that is byte order.
    names.sort();
    let mut out = String::from(
        "/// Every migration file, `(name, text)`, in order: `apps/server/migrations/*.sql` as db.ts\n\
         /// reads them, embedded at build time.\n\
         pub static MIGRATIONS: &[(&str, &str)] = &[\n",
    );
    for name in &names {
        let path = dir.join(name);
        println!("cargo:rerun-if-changed={}", path.display());
        writeln!(
            out,
            "    ({name:?}, include_str!({:?})),",
            path.display().to_string()
        )?;
    }
    out.push_str("];\n");
    Ok(out)
}

fn main() -> Result<(), Box<dyn Error>> {
    let out_dir = std::env::var_os("OUT_DIR").ok_or("OUT_DIR is not set")?;
    let manifest_dir = std::env::var("CARGO_MANIFEST_DIR")?;
    let text = generate(&manifest_dir)
        .unwrap_or_else(|e| format!("compile_error!({:?});\n", format!("migrations: {e}")));
    std::fs::write(PathBuf::from(out_dir).join("migrations.rs"), text)?;
    Ok(())
}
