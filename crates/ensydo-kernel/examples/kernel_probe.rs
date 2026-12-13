//! What the kernel costs in a WASM build: unlocks a key blob (Argon2id, XChaCha20-Poly1305),
//! derives the identity (X25519) and record IDs (BLAKE2b), so their code stays in the binary.
//! rust.yml's size budget measures this example's `.wasm` (`crates/dev/wasm-size.sh`) until the
//! binding crate exists.

use std::hint::black_box;

use ensydo_kernel::keys::{self, record_ids};
use ensydo_kernel::random::Random;
use ensydo_types::keys::{KdfAlg, KdfParams, UnlockSlot};

struct Counter(u8);
impl Random for Counter {
    fn fill(&mut self, dest: &mut [u8]) {
        for b in dest {
            self.0 = self.0.wrapping_add(1);
            *b = self.0;
        }
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let rng = &mut Counter(black_box(0));
    let kdf = KdfParams {
        alg: KdfAlg::Argon2id13,
        opslimit: 1,
        memlimit: black_box(8192),
    };
    let mk = keys::generate_key(rng);
    let recovery = keys::generate_recovery_key(rng)?;
    let blob = keys::key_blob(
        UnlockSlot::Passphrase(keys::wrap_master_key(
            rng,
            mk.as_slice(),
            black_box("pw"),
            kdf,
        )?),
        keys::wrap_with_recovery_key(rng, mk.as_slice(), &recovery)?,
    );
    black_box(serde_json::to_vec(&blob)?);
    black_box(keys::unwrap_master_key(rng, &blob, black_box("pw"))?);
    black_box(keys::derive_identity(mk.as_slice())?);
    let id_key = keys::derive_id_key(mk.as_slice())?;
    black_box(record_ids::settings(id_key.as_slice())?);
    black_box(keys::fingerprint(black_box("cHVi"), None)?);
    black_box(keys::derive_login_keys("a@b.c", "pw", &kdf)?);
    // Merging two versions of a record (merge.rs, diff3.rs, js.rs).
    let a: serde_json::Value = serde_json::from_str(black_box(
        r#"{"type":"item","t":"1","fields":{"title":"a","body":"x\ny","checklist":{}}}"#,
    ))?;
    let b: serde_json::Value = serde_json::from_str(black_box(
        r#"{"type":"item","t":"2","fields":{"title":"b","body":"x\nz"}}"#,
    ))?;
    if let (Some(a), Some(b)) = (a.as_object(), b.as_object()) {
        let merged = ensydo_kernel::merge::merge_payloads(a, b, Some(a))?;
        // Sealing and opening it as a record (record_crypto.rs: zlib-rs, XChaCha20-Poly1305).
        let at = ensydo_kernel::record_crypto::RecordAddress {
            space_id: "s",
            id: "r",
            key_id: "master",
        };
        let value = serde_json::Value::Object(merged.clone());
        let sealed = ensydo_kernel::record_crypto::encrypt_json(rng, &at, mk.as_slice(), &value)?;
        black_box(ensydo_kernel::record_crypto::decrypt_json(
            &at,
            mk.as_slice(),
            &sealed,
        )?);
        black_box(ensydo_kernel::js::canonical_json(
            &serde_json::Value::Object(merged),
        ));
    }
    Ok(())
}
