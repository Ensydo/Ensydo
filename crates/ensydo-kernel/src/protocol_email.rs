//! `protocol.ts`'s email addresses as valibot reads them: the feedback sheet's typed address
//! (`isFeedbackEmail`) and the server's `EmailSchema` (`ensydo-server`'s `routes/schema.rs`).

use crate::quickadd::text::trim;

/// valibot's `EMAIL_REGEX`:
/// `/^[\w+-]+(?:\.[\w+-]+)*@[\da-zA-Z]+(?:[.-][\da-zA-Z]+)*\.[a-zA-Z]{2,}$/u`.
#[must_use]
pub fn is_address(value: &str) -> bool {
    let Some((local, domain)) = value.split_once('@') else {
        return false;
    };
    let word = |c: char| c.is_ascii_alphanumeric() || matches!(c, '_' | '+' | '-');
    let local_ok = local
        .split('.')
        .all(|part| !part.is_empty() && part.chars().all(word));
    let Some((head, tld)) = domain.rsplit_once('.') else {
        return false;
    };
    // `[\da-zA-Z]+(?:[.-][\da-zA-Z]+)*`: alphanumeric runs joined by single dots or hyphens.
    let head_ok = head
        .split(['.', '-'])
        .all(|part| !part.is_empty() && part.chars().all(|c| c.is_ascii_alphanumeric()));
    let tld_ok = tld.len() >= 2 && tld.chars().all(|c| c.is_ascii_alphabetic());
    local_ok && head_ok && tld_ok
}

/// `v.pipe(v.string(), v.trim(), v.toLowerCase(), v.maxLength(254), v.email())`: the address
/// as it's kept, `None` when it isn't one. `maxLength` counts UTF-16 code units, as JS does.
#[must_use]
pub fn email(value: &str) -> Option<String> {
    let email = trim(value).to_lowercase();
    (email.encode_utf16().count() <= 254 && is_address(&email)).then_some(email)
}

/// `protocol.ts` `isFeedbackEmail`: whether the feedback sheet's typed address is one.
#[must_use]
pub fn is_feedback_email(value: &str) -> bool {
    email(value).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn emails_as_valibot_reads_them() {
        assert_eq!(
            email(" A.B+c@Example.test ").as_deref(),
            Some("a.b+c@example.test")
        );
        assert!(is_feedback_email("a@b-c.d.example"));
        for bad in [
            "a",
            "a@b",
            "a@b.c",
            "a..b@x.test",
            ".a@x.test",
            "a@-x.test",
            "a@x..test",
            "a@b@x.test",
            "ä@x.test",
            "a@x.t3st",
            "",
        ] {
            assert!(!is_feedback_email(bad), "{bad}");
        }
        assert!(!is_feedback_email(&format!("{}@x.test", "a".repeat(250))));
        assert!(is_feedback_email(&format!("{}@x.test", "a".repeat(247))));
    }
}
