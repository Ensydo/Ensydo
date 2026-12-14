//! `protocol.ts`'s email check on `ensydo-kernel`'s `protocol_email`.

use ensydo_kernel::protocol_email as e;
use wasm_bindgen::prelude::*;

/// `protocol.ts` `isFeedbackEmail`
#[wasm_bindgen(js_name = "protocol__isFeedbackEmail")]
pub fn is_feedback_email(email: &str) -> bool {
    e::is_feedback_email(email)
}
