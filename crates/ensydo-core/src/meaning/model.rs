//! The embedding model search by meaning runs on the device (`apps/web/src/lib/meaning/model.ts`):
//! Granite Embedding 97M multilingual r2 (IBM, Apache-2.0), int8. Its files aren't in the app:
//! they're downloaded from where the server says (`InstanceInfo.models`), gzipped and named by the
//! SHA-256 of what they hold (`<base>/<sha256>.gz`). Every file is checked against its SHA-256 and
//! size here, over the whole file, before it's kept and again before every load (the binding's
//! `meaning::model_files`).
//!
//! THE one place the native app's model files are named. They're the web's model in other forms,
//! for the native runtime: the model in ONNX Runtime's own format (`.ort`), converted by us
//! (dev/onnxruntime/model.sh) for the runtime the app ships, which is built with only the model's
//! operators and reads only that format; the tokenizer as the compact file the binding's tokenizer
//! reads (crates/dev/meaning-tokenizer/convert.py), about 9 MB in memory where the JSON took
//! 220 MB.

/// What a file is to the code (`ModelFile.role`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Role {
    /// The model (`.ort`): one file, no external data.
    Model,
    /// The tokenizer (the compact file `convert.py` writes from `tokenizer.json`).
    Tokenizer,
}

/// A file of the model (`ModelFile`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ModelFile {
    /// What it is.
    pub role: Role,
    /// SHA-256 (hex, lower case) of the file unpacked: its name on the server (`<sha256>.gz`).
    pub sha256: &'static str,
    /// Bytes unpacked: exactly this many, or it's refused.
    pub size: u64,
    /// Bytes as downloaded (gzipped), for the setting's "{size}".
    pub download: u64,
}

/// The model (`EmbeddingModel`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EmbeddingModel {
    /// Its id: in every stored block, so another model's blocks are dropped and made again.
    pub id: &'static str,
    /// Its name.
    pub name: &'static str,
    /// The vectors' length.
    pub dims: usize,
    /// Tokens per text at most (longer ones are cut, the last token kept).
    pub max_tokens: usize,
    /// Its files.
    pub files: [ModelFile; 2],
}

/// `MODEL`: the model the native app downloads and runs. Pooling is the first token's (CLS),
/// normalized (`embed.worker.ts`).
pub const MODEL: EmbeddingModel = EmbeddingModel {
    // The web's id with `-native`: the native runtime's vectors may differ in the last bits.
    id: "granite-97m-multilingual-r2-q8-native",
    name: "Granite Embedding 97M multilingual r2",
    dims: 384,
    max_tokens: 256,
    files: [
        ModelFile {
            role: Role::Model,
            // ibm-granite/granite-embedding-97m-multilingual-r2 onnx/model_quint8_avx2.onnx (the
            // web's, a6022dd8…) converted to `.ort` by dev/onnxruntime/model.sh: this one file,
            // the conversion of onnxruntime.yml's run 51942437680 (whose libraries the app links).
            // Conversions differ in their bytes, not their content: ort-model-check.py's canonical
            // digest of it is versions.env's MODEL_ORT_DIGEST.
            sha256: "5727a5927ae06090d9c7e22d18b05b8c559961693f3f9dc7f343c5eba8900225",
            size: 98_386_744,
            download: 70_532_323,
        },
        ModelFile {
            role: Role::Tokenizer,
            // The model's tokenizer.json (4f2842d5…, the web's) as convert.py writes it.
            sha256: "6b496522b82c6cdcfc5a32f65c58ed1f41319ca32e9a4b4f64d51f83305836e4",
            size: 9_262_972,
            download: 5_175_978,
        },
    ],
};

impl EmbeddingModel {
    /// `downloadSize`: what a download of the model takes, in bytes.
    #[must_use]
    pub fn download_size(&self) -> u64 {
        self.files.iter().map(|f| f.download).sum()
    }

    /// The file with `role`.
    #[must_use]
    pub fn file(&self, role: Role) -> Option<&ModelFile> {
        self.files.iter().find(|f| f.role == role)
    }
}

/// `fileUrl`: where a file of the model is, below the base the server names.
#[must_use]
pub fn file_url(base: &str, file: &ModelFile) -> String {
    format!("{}/{}.gz", base.trim_end_matches('/'), file.sha256)
}

/// `modelBase` (`base.ts`): the server's `models` (`InstanceInfo.models`) made whole against the
/// server's address; none when it isn't an http(s) URL then. Plain http is as safe as https for
/// the files themselves: each is checked against its SHA-256 before it's kept.
#[must_use]
pub fn model_base(server: &str, models: &str) -> Option<String> {
    let url = url::Url::parse(server).ok()?.join(models).ok()?;
    matches!(url.scheme(), "https" | "http").then(|| url.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_base_is_made_whole_against_the_server() {
        assert_eq!(
            model_base("https://app.ensydo.com", "/api/models").as_deref(),
            Some("https://app.ensydo.com/api/models")
        );
        assert_eq!(
            model_base("https://tasks.example/", "https://cdn.example/m").as_deref(),
            Some("https://cdn.example/m")
        );
        assert_eq!(model_base("https://tasks.example", "file:///m"), None);
        assert_eq!(
            model_base("http://10.0.2.2:3000", "/models").as_deref(),
            Some("http://10.0.2.2:3000/models")
        );
        assert_eq!(model_base("not a url", "/models"), None);
    }

    #[test]
    fn names_each_file_by_its_hash_below_the_base() {
        let f = MODEL.file(Role::Tokenizer).unwrap();
        assert_eq!(
            file_url("https://models.example/m//", f),
            format!("https://models.example/m/{}.gz", f.sha256)
        );
        assert_eq!(MODEL.download_size(), 70_532_323 + 5_175_978);
    }

    #[test]
    fn hashes_are_lower_case_hex() {
        for f in MODEL.files {
            assert_eq!(f.sha256.len(), 64);
            assert!(f.sha256.chars().all(|c| matches!(c, '0'..='9' | 'a'..='f')));
        }
    }
}
