//! Turning a text into its vector (the web's `embed.worker.ts` `embedOne`): tokenized, cut to the
//! model's tokens (the last, its end marker, kept: `Tokenizer::encode_for_model`), run, the first
//! output's first `dims` values (the CLS token's) normalized.

use super::MeaningError;

/// What embeds texts: ONNX Runtime ([`super::load::Runtime`]) in the app, a stand-in in tests.
pub trait Embed: Send {
    /// `text`'s vector, normalized.
    ///
    /// # Errors
    /// The tokenizer or the runtime failed.
    fn embed(&mut self, text: &str) -> Result<Vec<f32>, MeaningError>;
}

#[cfg(feature = "meaning")]
impl Embed for super::load::Runtime {
    fn embed(&mut self, text: &str) -> Result<Vec<f32>, MeaningError> {
        let fail = |e: &dyn std::fmt::Display| MeaningError::failed(e);
        let ids: Vec<i64> = self
            .tokenizer
            .encode_for_model(text, self.max_tokens)
            .into_iter()
            .map(i64::from)
            .collect();
        let n = ids.len();
        let mask = vec![1_i64; n];
        let ids = ort::value::Tensor::from_array(([1_usize, n], ids)).map_err(|e| fail(&e))?;
        let mask = ort::value::Tensor::from_array(([1_usize, n], mask)).map_err(|e| fail(&e))?;
        let out = self
            .session
            .run(ort::inputs!["input_ids" => ids, "attention_mask" => mask])
            .map_err(|e| fail(&e))?;
        let (_, first) = out.iter().next().ok_or_else(|| fail(&"no output"))?;
        let (_, data) = first.try_extract_tensor::<f32>().map_err(|e| fail(&e))?;
        let mut v: Vec<f32> = data.iter().take(self.dims).copied().collect();
        if v.len() != self.dims {
            return Err(fail(&"the output is shorter than the model's vectors"));
        }
        ensydo_core::meaning::vectors::normalize(&mut v);
        Ok(v)
    }
}
