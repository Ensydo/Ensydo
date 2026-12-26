//! What renaming a tag does, for the rename sheet to say it while typing.

use ensydo_kernel::tags::rename_merges;

/// The tag among `tags` that renaming `tag` to `name` (as typed) merges it with; none when no
/// other tag has that name.
#[uniffi::export]
#[must_use]
#[expect(
    clippy::needless_pass_by_value,
    reason = "uniffi hands a Kotlin list over by value"
)]
pub fn tag_rename_merges(tag: &str, name: &str, tags: Vec<String>) -> Option<String> {
    rename_merges(tag, name, &tags).cloned()
}
