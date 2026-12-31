//! Payloads about people and sharing.

use serde::{Deserialize, Serialize};

use super::{AttachmentEntry, Extra, Stamped};
use crate::js::{JsNumber, Record};

/// `ContactFieldsSchema`: someone the user shares lists with: their first-seen public key.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ContactFields {
    /// The contact's user ID.
    #[serde(rename = "userId")]
    pub user_id: String,
    /// Their email.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub email: Option<Option<String>>,
    /// Their public key.
    #[serde(rename = "publicKey")]
    pub public_key: String,
    /// Their first-seen post-quantum key.
    #[serde(
        default,
        rename = "kemPublicKey",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub kem_public_key: Option<String>,
    /// The key was verified.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub verified: Option<bool>,
    /// Their profile space.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub profile: Option<Option<String>>,
    /// The generation of identity keys `publicKey` is of.
    #[serde(
        default,
        rename = "keyEpoch",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub key_epoch: Option<u64>,
    /// The profile space whose key was stored apart from the list keys.
    #[serde(
        default,
        rename = "profileApart",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub profile_apart: Option<Option<String>>,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `ProfileFieldsSchema`: a user's profile, the only record in their profile space.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProfileFields {
    /// Display name.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub name: Option<Option<String>>,
    /// Avatar letters without a picture.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub initials: Option<Option<String>>,
    /// Avatar colour (palette name).
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub color: Option<Option<String>>,
    /// Picture as a data URL.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub avatar: Option<Option<String>>,
    /// Name taken from single sign-on (removed).
    #[serde(
        default,
        rename = "nameFromOidc",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub name_from_oidc: Option<bool>,
    /// Avatar taken from single sign-on (removed).
    #[serde(
        default,
        rename = "avatarFromOidc",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub avatar_from_oidc: Option<bool>,
    /// SHA-256 of the provider's picture, or "removed".
    #[serde(
        default,
        rename = "avatarHash",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub avatar_hash: Option<Option<String>>,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `AgentFieldsSchema`: one of the user's agents.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AgentFields {
    /// The agent's ID.
    #[serde(rename = "agentId")]
    pub agent_id: String,
    /// Its name.
    pub name: String,
    /// The agent's master key, base64.
    pub key: String,
    /// When it was removed (ISO).
    #[serde(
        default,
        rename = "deletedAt",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub deleted_at: Option<Option<String>>,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `PlacementFieldsSchema`: where the user keeps a list in their sidebar.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlacementFields {
    /// The list.
    pub list: String,
    /// The parent it sits under.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub parent: Option<Option<String>>,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `OwnerFieldsSchema`: whom the user takes for a list's owner.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OwnerFields {
    /// The list.
    pub list: String,
    /// The owner's user ID.
    pub user: String,
    /// Who the owner is handing it to.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub next: Option<Option<String>>,
    /// The owner known before the user's devices saw them leave.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub prior: Option<Option<String>>,
    /// Who hands it to `next`, when that isn't `user`.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub giver: Option<Option<String>>,
    /// The newest version of the list's key that came from its owner.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seen: Option<u64>,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `InvitedFieldsSchema`: an address invited to a list by email that had no account yet.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct InvitedFields {
    /// The list.
    pub list: String,
    /// The address, lower-cased.
    pub email: String,
    /// When it was invited (ISO).
    pub at: String,
    /// The invitation went out or was withdrawn.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub done: Option<bool>,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `ExpectedFieldsSchema`: a list invitation the user said yes to before it came.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ExpectedFields {
    /// The list.
    pub list: String,
    /// The inviter's user ID.
    pub from: String,
    /// The inviter's public key.
    #[serde(rename = "publicKey")]
    pub public_key: String,
    /// When the user accepted (ISO).
    pub at: String,
    /// The invitation the yes goes to, noted before joining it (none yet: "").
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub share: Option<String>,
    /// Joined or declined.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub done: Option<bool>,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `InviteTimesFieldsSchema`: when the user, as a list's owner, invited a person and when they
/// were gone from it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct InviteTimesFields {
    /// The list.
    pub list: String,
    /// The person's user ID.
    pub user: String,
    /// Their public key; another key has a record of its own.
    #[serde(rename = "publicKey")]
    pub public_key: String,
    /// When the user last invited them (ms).
    #[serde(
        rename = "invitedAt",
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub invited_at: Option<JsNumber>,
    /// When they were last known to be out of it (ms).
    #[serde(
        rename = "goneAt",
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub gone_at: Option<JsNumber>,
    /// The generation of identity keys it was written in.
    #[serde(rename = "keyEpoch")]
    pub key_epoch: u32,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `ViewLinkFieldsSchema.layout`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ViewLinkLayout {
    /// As a list.
    List,
    /// As a board.
    Board,
}

/// `ViewLinkFieldsSchema`: the list's live read-only link.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ViewLinkFields {
    /// The list.
    pub list: String,
    /// The link's ID on the server.
    pub link: String,
    /// The link's token.
    pub token: String,
    /// The link's secret.
    pub secret: String,
    /// When it stops working (ISO); null: never.
    #[serde(
        default,
        rename = "expiresAt",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub expires_at: Option<Option<String>>,
    /// Turned off or expired.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub off: Option<bool>,
    /// The list got a new key version after turning off.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub rekeyed: Option<bool>,
    /// How the link shows the list.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub layout: Option<ViewLinkLayout>,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `MemberFieldsSchema`: someone in a shared list, with their public key.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MemberFields {
    /// The member's user ID.
    pub user: String,
    /// Their public key.
    #[serde(rename = "publicKey")]
    pub public_key: String,
    /// Taken out or gone.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub removed: Option<bool>,
    /// The newest key version they hold.
    #[serde(
        default,
        rename = "keyVersion",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub key_version: Option<u64>,
    /// They can't read some records under key versions older than this: write those again.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub rewrite: Option<u64>,
    /// The generation of identity keys `publicKey` is of.
    #[serde(
        default,
        rename = "keyEpoch",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub key_epoch: Option<u64>,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `CommentFieldsSchema`: a comment on a task.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CommentFields {
    /// The task's record ID.
    pub item: String,
    /// Markdown.
    pub body: String,
    /// The author's user ID.
    pub author: String,
    /// When it was created (ISO).
    #[serde(rename = "createdAt")]
    pub created_at: String,
    /// When it was edited (ISO).
    #[serde(
        default,
        rename = "editedAt",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub edited_at: Option<Option<String>>,
    /// When it was deleted (ISO), null when restored.
    #[serde(
        default,
        rename = "deletedAt",
        skip_serializing_if = "Option::is_none",
        with = "crate::js::nullable"
    )]
    pub deleted_at: Option<Option<String>>,
    /// Files sent with the comment.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub attachments: Option<Record<AttachmentEntry>>,
    /// When values were written that were brought over to the copy a move made, by field (as
    /// `ItemFields::brought_at`).
    #[serde(
        default,
        rename = "broughtAt",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub brought_at: Option<Record<Stamped<Extra>>>,
    /// Written through an AI app.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::js::present::deserialize"
    )]
    pub via: Option<String>,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `ReadFieldsSchema`: up to when the user has read a task's comments.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReadFields {
    /// The task.
    pub item: String,
    /// ISO timestamp: comments created after it are unread.
    pub at: String,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `FollowFieldsSchema`: following a task or not.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FollowFields {
    /// The task.
    pub item: String,
    /// Following.
    pub on: bool,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `SeenFieldsSchema`: up to where the user has seen a space's activity.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SeenFields {
    /// The space.
    pub space: String,
    /// The sync position.
    pub seq: u64,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `LookedPayloadSchema` uses `SeenFieldsSchema` for its `fields`.
pub type LookedFields = SeenFields;

/// `ReminderSeenFieldsSchema`: the latest reminder of a task the user has seen.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReminderSeenFields {
    /// The task.
    pub item: String,
    /// Reminders due at or before this (ms) aren't shown again.
    pub at: u64,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `DeviceFieldsSchema`: one of the user's own devices.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DeviceFields {
    /// The device ID that ends every HLC timestamp it writes.
    pub device: String,
    /// What kind of device it is.
    pub ua: String,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `NOTIFY_LEVELS`: how much of a list's activity is notified.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NotifyLevel {
    /// What the defaults say.
    Default,
    /// Everything.
    All,
    /// Only what concerns the user.
    Mine,
    /// Nothing.
    Off,
}

/// `VIEW_TYPES`: how a list is shown (its view type), as the `listLayout` record says it.
/// Its own picklist, apart from the list record's `layout` (`list`, `board`), so `notebook` is
/// there from the start without making older apps reject a list.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ViewType {
    /// Rows.
    List,
    /// A column per section or group.
    Board,
    /// Only notes, the open one beside them.
    Notebook,
}

/// `ListLayoutFieldsSchema`: the view type this user picked for a list, on all their own
/// devices (personal space, one per list: `listLayoutRecordId`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ListLayoutFields {
    /// The list.
    pub list: String,
    /// The view type.
    pub layout: ViewType,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}

/// `NotifyFieldsSchema`: a list's notification level.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NotifyFields {
    /// The list.
    pub list: String,
    /// The level.
    pub level: NotifyLevel,
    /// Fields from newer clients.
    #[serde(flatten)]
    pub extra: Extra,
}
