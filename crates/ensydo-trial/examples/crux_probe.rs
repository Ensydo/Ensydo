//! What the crux pattern costs in a WASM build (crates/docs/adr-001-core-pattern.md, "Code
//! size"): the slice through its JSON face, so all of it stays in the binary. Measured by
//! `crates/dev/wasm-size.sh` next to `own_probe`.

use std::hint::black_box;

use ensydo_trial::JsonCore;
use ensydo_trial::crux::CruxCore;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut core = JsonCore::new(CruxCore::new());
    black_box(core.update(black_box(r#"{"event":"open","spaceId":"s1"}"#))?);
    black_box(core.resolve(0, black_box(r#"{"output":"records","records":[]}"#))?);
    black_box(core.update(black_box(
        r#"{"event":"complete","id":"a","now":"n","stamp":"s"}"#,
    ))?);
    black_box(core.resolve(1, black_box(r#"{"output":"many","records":[null]}"#))?);
    black_box(core.view()?);
    Ok(())
}
