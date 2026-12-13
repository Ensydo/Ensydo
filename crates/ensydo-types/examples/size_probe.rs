//! What these types cost in a WASM build: parses and writes every payload type and a sync page,
//! so their code stays in the binary. rust.yml's size budget measures this example's `.wasm`
//! (`crates/dev/wasm-size.sh`) until a real binding crate exists.

use std::hint::black_box;

use ensydo_types::payload::{Payload, parse_payload};
use ensydo_types::protocol::{PullResponse, PushRequest};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let json = black_box(include_str!("../fixtures/json/payload.item-full.json"));
    let payload: Payload = parse_payload(json)?;
    black_box(serde_json::to_vec(&payload)?);
    let page =
        black_box(include_bytes!("../fixtures/msgpack/PullResponse.page.msgpack").as_slice());
    let page: PullResponse = rmp_serde::from_slice(page)?;
    black_box(rmp_serde::to_vec_named(&page)?);
    let push = black_box(include_bytes!("../fixtures/msgpack/PushRequest.full.msgpack").as_slice());
    let push: PushRequest = rmp_serde::from_slice(push)?;
    black_box(rmp_serde::to_vec_named(&push)?);
    Ok(())
}
