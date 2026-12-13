//! `legacy-labels.ts`: the crypto labels from before the rename to Ensydo (todo's), read but never
//! written. Fixtures: `fixtures/keys.fixture.json` (the `old*` cases).

use ensydo_types::keys::{
    KdfParams, LoginLabels as LabelsInUse, LoginParams, LoginSlot, PasskeySlot,
};
use zeroize::Zeroizing;

use crate::encoding::{labelled, to_hex};
use crate::keys::{
    KeyError, LoginKeyPair, LoginLabels, derive_login_keys, derived_id, hash_id, login_keys_with,
    login_slot_kdf, open, passkey_wrapping_key,
};
use crate::sodium::{Key, generichash16, kdf_derive_from_key};

/// `OLD_LABELS`.
pub struct OldLabels {
    /// `recoveryKey`.
    pub recovery_key: &'static str,
    /// `sealedKey`.
    pub sealed_key: &'static str,
    /// `viewLink`.
    pub view_link: &'static str,
}

/// `OLD_LABELS`: the strings, for keys.rs's readers of what they sealed.
pub const OLD_LABELS: OldLabels = OldLabels {
    recovery_key: "todo recovery key v1",
    sealed_key: "todo sealed key v1",
    view_link: "todo view link v1",
};

/// `OLD_AAD.passphrase`.
pub const OLD_AAD_PASSPHRASE: &[u8] = b"todo key blob v2 passphrase";
/// `OLD_AAD.recovery`.
pub const OLD_AAD_RECOVERY: &[u8] = b"todo key blob v2 recovery";
/// `OLD_AAD.login`.
pub const OLD_AAD_LOGIN: &[u8] = b"todo key blob v2 login";

const OLD_LOGIN_LABELS: LoginLabels = LoginLabels {
    salt: "todo login salt",
    auth: "todoauth",
    wrap: "todowrap",
};

/// `deriveOldLoginKeys`: a password's login keys with todo's labels.
///
/// # Errors
/// [`KeyError::KdfMemory`].
pub fn derive_old_login_keys(
    email: &str,
    password: &str,
    kdf: &KdfParams,
) -> Result<LoginKeyPair, KeyError> {
    login_keys_with(email, password, OLD_LOGIN_LABELS, kdf)
}

/// `LoginKeys`: what clients derive from a login password with the account's parameters.
#[derive(Clone)]
pub struct AllLoginKeys {
    /// With Ensydo's labels.
    pub now: LoginKeyPair,
    /// What both ran with.
    pub kdf: KdfParams,
    /// With todo's labels, for `labels` 1 only.
    pub old: Option<LoginKeyPair>,
}

crate::keys::redacted_debug!(AllLoginKeys);

/// `deriveAllLoginKeys`.
///
/// # Errors
/// [`KeyError::KdfMemory`].
pub fn derive_all_login_keys(
    email: &str,
    password: &str,
    params: &LoginParams,
) -> Result<AllLoginKeys, KeyError> {
    let now = derive_login_keys(email, password, &params.kdf)?;
    let old = match params.labels {
        LabelsInUse::Ensydo => None,
        LabelsInUse::Legacy => Some(derive_old_login_keys(email, password, &params.kdf)?),
    };
    Ok(AllLoginKeys {
        now,
        kdf: params.kdf,
        old,
    })
}

/// `loginSlotParams`: what a login slot opens with.
#[must_use]
pub fn login_slot_params(slot: &LoginSlot) -> LoginParams {
    LoginParams {
        kdf: login_slot_kdf(slot),
        labels: if slot.labels.is_some() {
            LabelsInUse::Ensydo
        } else {
            LabelsInUse::Legacy
        },
    }
}

/// `OLD_PASSKEY_PRF_INPUT`.
pub const OLD_PASSKEY_PRF_INPUT: &[u8] = b"todo unlock v1";

/// `openOldPasskeySlot`.
///
/// # Errors
/// [`KeyError::WrongPasskey`].
pub fn open_old_passkey_slot(
    slot: &PasskeySlot,
    prf_output: &[u8],
    credential_id: &str,
) -> Result<Zeroizing<Vec<u8>>, KeyError> {
    let key = passkey_wrapping_key(prf_output, "todopkey")?;
    open(
        key.as_slice(),
        &slot.nonce,
        &slot.ciphertext,
        &labelled("todo key blob v2 passkey", credential_id),
    )
    .ok_or(KeyError::WrongPasskey)
}

/// `deriveOldReminderKey`: `crypto_kdf(MK, 1, "todormnd")`.
///
/// # Errors
/// For a master key that isn't 32 bytes.
pub fn derive_old_reminder_key(master_key: &[u8]) -> Result<Key, KeyError> {
    Ok(kdf_derive_from_key(1, "todormnd", master_key)?)
}

/// `oldReminderToken`.
///
/// # Errors
/// For a key longer than 64 bytes.
pub fn old_reminder_token(key: &[u8], item_id: &str, at: i64) -> Result<String, KeyError> {
    let msg = format!("todo reminder\0{item_id}\0{at}");
    Ok(to_hex(&generichash16(&[msg.as_bytes()], Some(key))?))
}

/// `deriveOldIdKey`: `crypto_kdf(MK, 1, "todorcid")`.
///
/// # Errors
/// For a master key that isn't 32 bytes.
pub fn derive_old_id_key(master_key: &[u8]) -> Result<Key, KeyError> {
    Ok(kdf_derive_from_key(1, "todorcid", master_key)?)
}

/// `oldKeyedId`: variant bits 111.
fn old_keyed_id(key: &[u8], label: &str, input: &str) -> Result<String, KeyError> {
    hash_id(
        Some(key),
        &format!("todo {label} record"),
        input,
        0xe0,
        0x1f,
    )
}

fn with_epoch(space_id: &str, epoch: Option<&str>) -> String {
    match epoch {
        Some(e) if !e.is_empty() => format!("{space_id}:{e}"),
        _ => space_id.to_owned(),
    }
}

/// `oldKeyedRecordIds`: record IDs keyed with todo's labels that something still looks up.
pub mod old_keyed_record_ids {
    use super::{KeyError, old_keyed_id, with_epoch};

    /// `seen`.
    ///
    /// # Errors
    /// For a key longer than 64 bytes (as every function here).
    pub fn seen(
        old_id_key: &[u8],
        space_id: &str,
        epoch: Option<&str>,
    ) -> Result<String, KeyError> {
        old_keyed_id(old_id_key, "seen", &with_epoch(space_id, epoch))
    }
    /// `looked`.
    ///
    /// # Errors
    /// As [`seen`].
    pub fn looked(
        old_id_key: &[u8],
        space_id: &str,
        epoch: Option<&str>,
    ) -> Result<String, KeyError> {
        old_keyed_id(old_id_key, "looked", &with_epoch(space_id, epoch))
    }
    /// `member`.
    ///
    /// # Errors
    /// As [`seen`].
    pub fn member(list_id_key: &[u8], user_id: &str) -> Result<String, KeyError> {
        old_keyed_id(list_id_key, "member", user_id)
    }
    /// `foldedArea`.
    ///
    /// # Errors
    /// As [`seen`].
    pub fn folded_area(old_id_key: &[u8], list_id: &str) -> Result<String, KeyError> {
        old_keyed_id(old_id_key, "folded area", list_id)
    }
}

/// `oldPersonalAreaIds`: with and without the personal space in it.
///
/// # Errors
/// For a key longer than 64 bytes.
pub fn old_personal_area_ids(
    old_id_key: &[u8],
    personal_space: &str,
) -> Result<[String; 2], KeyError> {
    Ok([
        old_keyed_id(old_id_key, "personal area", personal_space)?,
        old_keyed_id(old_id_key, "personal area", "")?,
    ])
}

/// `oldDerivedIds.moved`.
///
/// # Errors
/// None in practice.
pub fn old_moved_id(record_id: &str, under_id: &str) -> Result<String, KeyError> {
    derived_id("todo moved record", &format!("{record_id}:{under_id}"))
}

/// `oldDerivedIds.occurrence`.
///
/// # Errors
/// None in practice.
pub fn old_occurrence_id(item_id: &str, date: &str, due_time: &str) -> Result<String, KeyError> {
    derived_id(
        "todo occurrence record",
        &format!("{item_id}:{date}:{due_time}"),
    )
}

/// `legacyRecordIds`: unkeyed IDs from before they were keyed.
pub mod legacy_record_ids {
    use super::{KeyError, derived_id};

    fn spaced(personal_space: &str, space_id: &str, epoch: Option<&str>) -> String {
        match epoch {
            Some(e) if !e.is_empty() => format!("{personal_space}:{space_id}:{e}"),
            _ => format!("{personal_space}:{space_id}"),
        }
    }

    /// `seen`.
    ///
    /// # Errors
    /// None in practice (as every function here).
    pub fn seen(
        personal_space: &str,
        space_id: &str,
        epoch: Option<&str>,
    ) -> Result<String, KeyError> {
        derived_id("todo seen record", &spaced(personal_space, space_id, epoch))
    }
    /// `looked`.
    ///
    /// # Errors
    /// As [`seen`].
    pub fn looked(
        personal_space: &str,
        space_id: &str,
        epoch: Option<&str>,
    ) -> Result<String, KeyError> {
        derived_id(
            "todo looked record",
            &spaced(personal_space, space_id, epoch),
        )
    }
    /// `member`.
    ///
    /// # Errors
    /// As [`seen`].
    pub fn member(list_id: &str, user_id: &str) -> Result<String, KeyError> {
        derived_id("todo member record", &format!("{list_id}:{user_id}"))
    }
}
