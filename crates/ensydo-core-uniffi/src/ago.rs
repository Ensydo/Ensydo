//! How long ago a time was that only the shell knows (this device's last sync, as the account
//! menu says it): the core's `Ago`, so the shell neither rounds nor picks the unit itself.

/// The core's `Ago` as JSON (`{"count":2,"unit":"hour"}`) from `at` to `now` (ms), for the shell
/// to word; none under a minute, or when `at` is still to come.
#[uniffi::export]
#[must_use]
#[expect(clippy::cast_precision_loss, reason = "times in ms, far below 2^53")]
pub fn how_long_ago(at: i64, now: i64) -> Option<String> {
    let ago = ensydo_core::ago::ago_ms(at as f64, now as f64)?;
    serde_json::to_string(&ago).ok()
}

#[cfg(test)]
mod tests {
    use super::how_long_ago;

    #[test]
    fn the_largest_whole_unit_as_the_screens_have_it() {
        let now = 1_766_480_400_000;
        assert_eq!(how_long_ago(now, now), None);
        assert_eq!(how_long_ago(now + 5_000, now), None);
        assert_eq!(
            how_long_ago(now - 2 * 3_600_000 - 60_000, now).as_deref(),
            Some(r#"{"count":2,"unit":"hour"}"#)
        );
    }
}
