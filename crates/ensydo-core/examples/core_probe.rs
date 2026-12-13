//! What the core costs in a WASM build (`crates/docs/core-pattern.md`): a list opened and a task
//! completed through the boundary encoding (`to_parts`, `from_parts`), so serde_json and the
//! core stay in the binary. Measured by `crates/dev/wasm-size.sh` against `wasm-budget.txt`.

use std::hint::black_box;

use ensydo_core::{Answer, Core, Event};
use ensydo_types::parts::{from_parts, to_parts};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut core = Core::new();
    let open: Event = from_parts(
        black_box(r#"{"feature":"list","event":"open","spaceId":"s1"}"#),
        &[],
    )?;
    let asked = core.update(open);
    black_box(to_parts(&asked)?);
    let records: Answer = from_parts(black_box(r#"{"answer":"records","records":[]}"#), &[])?;
    let id = asked.iter().find_map(|r| r.id).ok_or("no request")?;
    black_box(to_parts(&core.resolve(black_box(id), records)?)?);
    let complete: Event = from_parts(
        black_box(r#"{"feature":"complete","event":"complete","id":"a","now":"n","stamp":"s"}"#),
        &[],
    )?;
    let asked = core.update(complete);
    black_box(to_parts(&asked)?);
    let many: Answer = from_parts(black_box(r#"{"answer":"many","records":[null]}"#), &[])?;
    let id = asked.iter().find_map(|r| r.id).ok_or("no request")?;
    black_box(to_parts(&core.resolve(black_box(id), many)?)?);
    black_box(to_parts(&core.view())?);
    Ok(())
}
