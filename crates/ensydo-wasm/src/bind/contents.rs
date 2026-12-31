//! What a file handed to `addAttachment` or `createComment` holds: its bytes, encrypted here, or
//! what `encryptFile` made of them on another thread (`sealed`, the web app's worker), which goes
//! to the upload as it is.

use ensydo_kernel::files::{SEALED_HEAD, check_sealed};
use ensydo_kernel::repo::attachments::seal_and_put;
use ensydo_kernel::sync::engine::EngineError;
use ensydo_kernel::sync::transport::Progress;
use wasm_bindgen::prelude::*;

use super::sync::Engine;
use crate::convert::{get, plain, uint};

/// A file's contents.
pub(crate) enum Contents {
    /// `data`: the file, to encrypt.
    Plain(Vec<u8>),
    /// `sealed`: `{ key, data, size }`, checked ([`check_sealed`]).
    Sealed {
        /// The file's key, base64.
        key: String,
        /// The ciphertext.
        data: js_sys::Uint8Array,
        /// The size before encryption.
        size: u64,
    },
}

impl Contents {
    /// `file.sealed`, else `file.data`. A sealed file whose key, size and bytes don't belong
    /// together throws here, before anything is uploaded.
    pub(crate) fn of(file: &JsValue) -> Result<Self, JsValue> {
        let sealed = get(file, "sealed")?;
        if sealed.is_undefined() {
            let data = get(file, "data")?
                .dyn_into::<js_sys::Uint8Array>()
                .map_err(|_| plain("file.data must be a Uint8Array"))?;
            return Ok(Self::Plain(data.to_vec()));
        }
        let data = get(&sealed, "data")?
            .dyn_into::<js_sys::Uint8Array>()
            .map_err(|_| plain("file.sealed.data must be a Uint8Array"))?;
        let key = get(&sealed, "key")?.as_string().unwrap_or_default();
        let size = uint(get(&sealed, "size")?.as_f64().unwrap_or(f64::NAN))?;
        let head = u32::try_from(SEALED_HEAD).unwrap_or(u32::MAX);
        let head = data.subarray(0, head.min(data.length())).to_vec();
        check_sealed(&head, u64::from(data.length()), &key, size).map_err(plain)?;
        Ok(Self::Sealed { key, data, size })
    }

    /// The size before encryption.
    pub(crate) fn size(&self) -> u64 {
        match self {
            Self::Plain(data) => data.len() as u64,
            Self::Sealed { size, .. } => *size,
        }
    }

    /// Uploads it, encrypted; its key.
    pub(crate) async fn upload(
        &self,
        engine: &Engine,
        space: &str,
        id: &str,
        item: &str,
        progress: Option<Progress>,
    ) -> Result<String, EngineError> {
        match self {
            Self::Plain(data) => seal_and_put(engine, space, id, item, data, progress).await,
            Self::Sealed { key, data, .. } => {
                engine
                    .files()?
                    .put_js(space, id, item, data, progress)
                    .await?;
                Ok(key.clone())
            }
        }
    }
}
