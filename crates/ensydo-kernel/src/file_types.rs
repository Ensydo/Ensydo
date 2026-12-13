//! `file-types.ts`: a file's MIME type by its name's ending, for files stored without one.
//! Tests: `packages/core/src/file-types.test.ts` (on the shim).

/// `file-types.ts` `TYPES`: endings (lower case) and their MIME types.
const TYPES: &[(&str, &str)] = &[
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("avif", "image/avif"),
    ("svg", "image/svg+xml"),
    ("bmp", "image/bmp"),
    ("heic", "image/heic"),
    ("mp4", "video/mp4"),
    ("m4v", "video/mp4"),
    ("mov", "video/quicktime"),
    ("webm", "video/webm"),
    ("mkv", "video/x-matroska"),
    ("ogv", "video/ogg"),
    ("mp3", "audio/mpeg"),
    ("m4a", "audio/mp4"),
    ("aac", "audio/aac"),
    ("wav", "audio/wav"),
    ("ogg", "audio/ogg"),
    ("oga", "audio/ogg"),
    ("opus", "audio/ogg"),
    ("flac", "audio/flac"),
    ("pdf", "application/pdf"),
    ("txt", "text/plain"),
    ("log", "text/plain"),
    ("md", "text/markdown"),
    ("markdown", "text/markdown"),
    ("json", "application/json"),
    ("xml", "application/xml"),
    ("yaml", "application/yaml"),
    ("yml", "application/yaml"),
    ("toml", "application/toml"),
    ("ini", "text/plain"),
    ("csv", "text/csv"),
    ("tsv", "text/tab-separated-values"),
    ("zip", "application/zip"),
];

/// `file-types.ts` `typeByName`: the MIME type for the name's ending (`/\.([a-z0-9]{1,8})$/i`),
/// `""` when it's none of [`TYPES`]. Tests: `file-types.test.ts`.
#[must_use]
pub fn type_by_name(name: &str) -> &'static str {
    let Some((_, ext)) = name.rsplit_once('.') else {
        return "";
    };
    if ext.is_empty() || ext.len() > 8 || !ext.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return "";
    }
    let ext = ext.to_ascii_lowercase();
    TYPES.iter().find(|(e, _)| *e == ext).map_or("", |(_, t)| t)
}

#[cfg(test)]
mod tests {
    use super::type_by_name;

    #[test]
    fn knows_the_common_endings_in_any_case() {
        assert_eq!(type_by_name("1-home-peek.mp4"), "video/mp4");
        assert_eq!(type_by_name("Clip.MOV"), "video/quicktime");
        assert_eq!(type_by_name("a.tar.zip"), "application/zip");
        assert_eq!(type_by_name("notes"), "");
        assert_eq!(type_by_name("weird.xyz"), "");
        assert_eq!(type_by_name(".mp4.part"), "");
        assert_eq!(type_by_name("x.markdown"), "text/markdown");
        assert_eq!(type_by_name("x.markdowns"), "");
    }
}
