//! Search by meaning, size probe (rOhEQvBu): opens the embedding model in ONNX Runtime and its
//! tokenizer, and embeds one text, so the release library links all of both. Measuring the app's
//! size only: nothing calls it yet.

use crate::CoreError;

/// Opens `model` (ONNX) and `tokenizer` (tokenizer.json), tokenizes `text` and runs the model on
/// it; the length of the first output. Mirrors nothing in TS yet (apps/web/src/lib/meaning).
#[uniffi::export]
#[expect(
    clippy::needless_pass_by_value,
    reason = "UniFFI makes a Kotlin ByteArray of a Vec<u8> only"
)]
pub fn meaning_probe(model: Vec<u8>, tokenizer: Vec<u8>, text: String) -> Result<u64, CoreError> {
    let fail = |e: &dyn std::fmt::Display| CoreError::Decode {
        reason: e.to_string(),
    };
    let tok = std::str::from_utf8(&tokenizer).map_err(|e| fail(&e))?;
    let tok = tokenizers::from_json(tok).map_err(|e| fail(&e))?;
    let enc = tok
        .encode(text.as_str(), &tokenizers::EncodeOptions::default())
        .wait()
        .map_err(|e| fail(&e))?;
    let ids: Vec<i64> = enc
        .first()
        .ok_or_else(|| fail(&"no encoding"))?
        .ids()
        .iter()
        .map(|&i| i64::from(i))
        .collect();
    let n = ids.len();
    let env = ort::init().build().map_err(|e| fail(&e))?;
    let mut session = ort::session::Session::builder(&env)
        .map_err(|e| fail(&e))?
        .commit_from_memory(&model)
        .map_err(|e| fail(&e))?;
    let mask = vec![1_i64; n];
    let ids = ort::value::Tensor::from_array(([1_usize, n], ids)).map_err(|e| fail(&e))?;
    let mask = ort::value::Tensor::from_array(([1_usize, n], mask)).map_err(|e| fail(&e))?;
    let out = session
        .run(ort::inputs!["input_ids" => ids, "attention_mask" => mask])
        .map_err(|e| fail(&e))?;
    let (_, first) = out.iter().next().ok_or_else(|| fail(&"no output"))?;
    let (_, data) = first.try_extract_tensor::<f32>().map_err(|e| fail(&e))?;
    Ok(data.len() as u64)
}
