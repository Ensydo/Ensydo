//! The Android app's `CoreReaders.kt` is made from the screens' readers' one declaration
//! (`ensydo_core::screen_readers!`): this test writes what it should say and fails when the
//! committed file says otherwise. `UPDATE_READERS=1 cargo test -p ensydo-core-uniffi --test
//! readers` writes it again.
#![expect(
    clippy::unwrap_used,
    clippy::disallowed_methods,
    reason = "a test that writes and reads the generated file; a panic fails it"
)]

use std::fmt::Write as _;
use std::path::PathBuf;

#[derive(PartialEq)]
enum Kind {
    Published,
    Core,
    CoreMaybe,
}

struct Reader {
    name: &'static str,
    doc: &'static str,
    failed: &'static str,
    kind: Kind,
}

macro_rules! readers {
    (
        published { $( $(#[doc = $pdoc:literal])* fn $pname:ident($pin:ty) via $via:ident, $pfailed:literal; )* }
        core { $( $(#[doc = $cdoc:literal])* fn $cname:ident($cin:ty), $cfailed:literal; )* }
        core_maybe { $( $(#[doc = $mdoc:literal])* fn $mname:ident($min:ty), $mfailed:literal; )* }
    ) => {{
        let mut all = Vec::new();
        $( all.push(Reader { name: stringify!($pname), doc: concat!($($pdoc, "\n"),*), failed: $pfailed, kind: Kind::Published }); )*
        $( all.push(Reader { name: stringify!($cname), doc: concat!($($cdoc, "\n"),*), failed: $cfailed, kind: Kind::Core }); )*
        $( all.push(Reader { name: stringify!($mname), doc: concat!($($mdoc, "\n"),*), failed: $mfailed, kind: Kind::CoreMaybe }); )*
        all
    }};
}

/// `quick_add` → `quickAdd`, as UniFFI names the Kotlin method.
fn camel(name: &str) -> String {
    let mut out = String::new();
    let mut up = false;
    for c in name.chars() {
        if c == '_' {
            up = true;
        } else if up {
            out.extend(c.to_uppercase());
            up = false;
        } else {
            out.push(c);
        }
    }
    out
}

fn kdoc(out: &mut String, doc: &str, indent: &str) {
    out.push_str(indent);
    out.push_str("/**\n");
    for line in doc.lines() {
        let line = line.strip_prefix(' ').unwrap_or(line);
        if line.is_empty() {
            writeln!(out, "{indent} *").unwrap();
        } else {
            writeln!(out, "{indent} * {line}").unwrap();
        }
    }
    out.push_str(indent);
    out.push_str(" */\n");
}

fn kotlin(readers: &[Reader]) -> String {
    let mut out = String::from(
        "// Made from the core's screen readers (`ensydo_core::screen_readers!`,
// crates/ensydo-core/src/screens/readers.rs) by crates/ensydo-core-uniffi/tests/readers.rs.
// Don't edit: `UPDATE_READERS=1 cargo test -p ensydo-core-uniffi --test readers` writes it again.
package com.ensydo.nativeapp.core

import uniffi.ensydo_core_uniffi.Core

/** The core's screen readers, as JSON in and out. Each is null when it can't be read. Never on the main thread. */
interface CoreReaders {
    /** Runs [call] on the open core ([what] names it for the main-thread check); null when it's closed or [call] fails ([failed] goes to the log). */
    fun <T> reading(what: String, failed: String, call: (Core) -> T): T?
",
    );
    for r in readers {
        let name = camel(r.name);
        out.push('\n');
        kdoc(&mut out, r.doc, "    ");
        writeln!(
            out,
            "    fun {name}(input: String): String? = reading(\"core.{name}\", \"{}\") {{ it.{name}(input) }}",
            r.failed
        )
        .unwrap();
    }
    out.push_str(
        "}

/** The readers a screen asks through its [ScreenSource], worked out on the core's thread: null without a core. */
interface ScreenReaders {
    /** The open core's readers; null without one (a preview's or a test's fake overrides the readers it uses). */
    val readers: CoreReaders? get() = null
",
    );
    for r in readers.iter().filter(|r| r.kind != Kind::Published) {
        let name = camel(r.name);
        out.push('\n');
        kdoc(&mut out, r.doc, "    ");
        writeln!(
            out,
            "    fun {name}(input: String): String? = readers?.{name}(input)"
        )
        .unwrap();
    }
    out.push_str("}\n");
    out
}

#[test]
fn the_android_readers_are_made_from_the_declaration() {
    let readers = ensydo_core::screen_readers!(readers);
    assert!(readers.iter().any(|r| r.kind == Kind::Published));
    let want = kotlin(&readers);
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(
        "../../apps/android/native/app/src/main/java/com/ensydo/nativeapp/core/CoreReaders.kt",
    );
    if std::env::var_os("UPDATE_READERS").is_some() {
        std::fs::write(&path, &want).unwrap();
    }
    let have = std::fs::read_to_string(&path).unwrap_or_default();
    assert!(
        have == want,
        "CoreReaders.kt isn't what the readers' declaration makes: run `UPDATE_READERS=1 cargo test -p ensydo-core-uniffi --test readers`"
    );
}
