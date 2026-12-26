//! Turning a text into its vector (the web's `embed.worker.ts` `embedOne`): tokenized, cut to the
//! model's tokens (the last, its end marker, kept), run, the first output's first `dims` values
//! (the CLS token's) normalized.

use super::MeaningError;

/// What embeds texts: ONNX Runtime ([`super::load::Runtime`]) in the app, a stand-in in tests.
pub trait Embed: Send {
    /// `text`'s vector, normalized.
    ///
    /// # Errors
    /// The tokenizer or the runtime failed.
    fn embed(&mut self, text: &str) -> Result<Vec<f32>, MeaningError>;
}

/// The ids cut to `max` (at least 2), keeping the last: `embedOne`'s
/// `[...ids.slice(0, maxTokens - 1), ids.at(-1)]`.
#[must_use]
pub fn cut(mut ids: Vec<i64>, max: usize) -> Vec<i64> {
    if ids.len() > max {
        let last = ids.last().copied();
        ids.truncate(max.saturating_sub(1));
        ids.extend(last);
    }
    ids
}

#[cfg(feature = "meaning")]
impl Embed for super::load::Runtime {
    fn embed(&mut self, text: &str) -> Result<Vec<f32>, MeaningError> {
        let fail = |e: &dyn std::fmt::Display| MeaningError::failed(e);
        let enc = self.tokenizer.encode(text, true).map_err(|e| fail(&e))?;
        let ids = cut(
            enc.get_ids().iter().map(|&i| i64::from(i)).collect(),
            self.max_tokens,
        );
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

#[cfg(test)]
mod tests {
    use super::cut;

    #[test]
    fn a_long_text_keeps_its_end_marker() {
        assert_eq!(cut(vec![1, 2, 3, 4, 9], 3), vec![1, 2, 9]);
        assert_eq!(cut(vec![1, 9], 3), vec![1, 9]);
    }
}
