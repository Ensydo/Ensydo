//! The /sync messages (`packages/kernel/src/data/protocol.ts`). Their bodies are MessagePack
//! (`packages/kernel/src/shell/wire.ts`, [`crate::wire`]): ciphertexts travel as bytes. Requests are in
//! the form the server reads them (`v.parse` of their schema: its field order, defaults filled
//! in), not the TS client's (`sync/transport.ts` adds `protocol` last and may leave out empty
//! lists); the server takes either. Responses are in the order the server builds them
//! (`ensydo-server`'s `sync.rs` and `routes/sync.rs`).

use serde::{Deserialize, Serialize};

use crate::js::{Record, True};

/// `SYNC_PROTOCOL`: sent with every sync request; the server answers 426 to one before
/// [`MIN_SYNC_PROTOCOL`].
pub const SYNC_PROTOCOL: u32 = 7;
/// `MIN_SYNC_PROTOCOL`: the oldest one the server still syncs with.
pub const MIN_SYNC_PROTOCOL: u32 = 6;
/// `IDENTITY_EPOCH`: the generation of identity keys this build makes.
pub const IDENTITY_EPOCH: u32 = 2;
/// `MAX_CIPHERTEXT_BYTES`: upper bound for one encrypted record.
pub const MAX_CIPHERTEXT_BYTES: usize = 768 * 1024;
/// `MAX_PAYLOAD_BYTES`: upper bound for one record's plaintext JSON (UTF-8).
pub const MAX_PAYLOAD_BYTES: usize = 512 * 1024;
/// `MAX_PUSH_RECORDS`: records (and purges) per push at most.
pub const MAX_PUSH_RECORDS: usize = 500;
/// `MAX_PUSH_BYTES`: summed ciphertexts of one push at most; clients split larger pushes.
pub const MAX_PUSH_BYTES: usize = 4 * 1024 * 1024;
/// `MAX_PUSH_SPACE_DELETES`: list spaces one push may delete.
pub const MAX_PUSH_SPACE_DELETES: usize = 100;
/// `PULL_PAGE_SIZE`: records per pull page at most.
pub const PULL_PAGE_SIZE: usize = 2000;
/// `MAX_PULL_BYTES`: ciphertext bytes per pull page at most.
pub const MAX_PULL_BYTES: usize = 4 * 1024 * 1024;

/// `ServerRecord`: a record as the server stores and returns it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ServerRecord {
    /// The space (personal space or list) it's in.
    pub space_id: String,
    /// The record's ID.
    pub id: String,
    /// `"master"` (personal space) or `"<space id>:<version>"`.
    pub key_id: String,
    /// The server's sequence number of this version.
    pub seq: u64,
    /// The encrypted payload (`record-crypto.ts`).
    #[serde(with = "crate::parts::bytes")]
    pub ciphertext: Vec<u8>,
    /// In the trash, as the server noted it; older servers don't send it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trashed: Option<bool>,
}

/// `SpaceKind`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SpaceKind {
    /// The user's own space: settings, keys, their lists' placements.
    Personal,
    /// A list's space.
    List,
    /// A profile's space.
    Profile,
}

/// `SpaceRole`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SpaceRole {
    /// Owns it.
    Owner,
    /// May write.
    Editor,
    /// May only read.
    Viewer,
}

/// `SpaceInfo::old_key`: whoever is in the list.
pub const OLD_KEY: u8 = 1;
/// `SpaceInfo::old_key`: only if someone else was ever in it, which its member records say.
pub const OLD_KEY_IF_SHARED: u8 = 2;

/// `SpaceInfo`, in the order `spacesOf` (server `sync.ts`) builds it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SpaceInfo {
    /// The space's ID.
    pub id: String,
    /// What it is.
    pub kind: SpaceKind,
    /// This user's role in it.
    pub role: SpaceRole,
    /// How many users are in it (more than 1: shared).
    pub members: u32,
    /// Changes whenever its members do.
    #[serde(
        default,
        rename = "membersTag",
        skip_serializing_if = "Option::is_none"
    )]
    pub members_tag: Option<String>,
    /// Shared lists: who owns it now.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner: Option<String>,
    /// Owners only: a former member still holds the list's key (ISO timestamp).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rekey: Option<String>,
    /// Owners only: the list waits for one new key ([`OLD_KEY`], [`OLD_KEY_IF_SHARED`]).
    #[serde(default, rename = "oldKey", skip_serializing_if = "Option::is_none")]
    pub old_key: Option<u8>,
    /// With `old_key`: the apps of everyone in the list are ready for it.
    #[serde(
        default,
        rename = "oldKeyReady",
        skip_serializing_if = "Option::is_none"
    )]
    pub old_key_ready: Option<True>,
    /// Members who deleted their account, until the owner made a new key.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deleted: Option<Vec<String>>,
    /// Someone this user invited by email has a confirmed email and a key now.
    #[serde(
        default,
        rename = "pendingReady",
        skip_serializing_if = "Option::is_none"
    )]
    pub pending_ready: Option<True>,
    /// An invitation this user sent here is sealed to keys the server no longer holds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resend: Option<True>,
    /// The list has a live read-only link.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link: Option<True>,
    /// Only in what a device stores, never on the wire, and only on the personal space: the ID of
    /// the list that is the user's Inbox (named by their settings, or made here and named soon);
    /// `""`: none is; `"?"`: not known until the first sync is through. Not there: no sync by a
    /// version that names it yet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inbox: Option<String>,
}

/// `PullRequestSchema`: POST /api/sync/pull.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PullRequest {
    /// `SYNC_PROTOCOL`; older builds don't send it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub protocol: Option<u32>,
    /// Last seen seq per space; spaces missing here start at 0.
    pub cursors: Record<u64>,
    /// The sync epoch the cursors belong to.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub epoch: Option<String>,
    /// Pushes of this session whose answer never came (`PushRequest.push_id`): what was taken of
    /// one comes in `PullResponse.pushed`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pushed: Vec<String>,
}

/// How many pushes a pull may ask about.
pub const MAX_PULL_PUSHED: usize = 8;

/// What the server took of a push whose answer never came.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Pushed {
    /// `PushRequest.push_id`
    pub push_id: String,
    /// The records it wrote, as its answer said, in the spaces nothing went into since.
    pub accepted: Vec<Accepted>,
}

/// `PurgedRecord`: a record deleted for good; only this tombstone stays on the server.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PurgedRecord {
    /// Its space.
    pub space_id: String,
    /// Its ID.
    pub id: String,
    /// The tombstone's seq.
    pub seq: u64,
}

/// `PullResponse`, in the order the server builds it (`pull` in `sync.ts`, then the route adds
/// `identity` and `trash`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PullResponse {
    /// Every space the user belongs to.
    pub spaces: Vec<SpaceInfo>,
    /// Records newer than the cursors.
    pub records: Vec<ServerRecord>,
    /// Tombstones of purged records, in the same seq order as records.
    pub purged: Vec<PurgedRecord>,
    /// Pass as `cursors` in the next pull.
    pub cursors: Record<u64>,
    /// More records are waiting: pull again right away.
    pub more: bool,
    /// The database's sync epoch.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub epoch: Option<String>,
    /// This client's cursors are above every seq the database handed out: start over.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub restart: Option<True>,
    /// Changes whenever what `GET /api/shares` returns does.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shares: Option<String>,
    /// The generation of identity keys this server holds; missing: 1.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub identity: Option<u32>,
    /// This server notes which records are in the trash.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trash: Option<bool>,
    /// Of the pushes asked about, those that were the session's last one to write something in a
    /// space, with what they wrote there.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pushed: Vec<Pushed>,
}

/// `PushRecordSchema`: one record to write.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PushRecord {
    /// Its space.
    pub space_id: String,
    /// Its ID.
    pub id: String,
    /// `"master"` or `"<space id>:<version>"`.
    pub key_id: String,
    /// The encrypted payload.
    #[serde(with = "crate::parts::bytes")]
    pub ciphertext: Vec<u8>,
    /// seq of the version this one was merged on top of; 0 for a new record.
    pub base_seq: u64,
    /// A record that must never be overwritten (key records).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub create_only: Option<bool>,
    /// The record is in the trash.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trashed: Option<bool>,
    /// It went into the trash after the version this one was merged on top of: its time there
    /// starts anew (restored and trashed again between two syncs, the server saw neither).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trashed_anew: Option<bool>,
}

/// `PurgeSchema`: a record to delete for good.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Purge {
    /// Its space.
    pub space_id: String,
    /// Its ID.
    pub id: String,
    /// Only while the record is still at this version.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_seq: Option<u64>,
}

/// `PushRequestSchema`: POST /api/sync/push, as the server reads it (`purges` and
/// `delete_spaces` default to empty, so they're always there after parsing).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PushRequest {
    /// `SYNC_PROTOCOL`; older builds don't send it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub protocol: Option<u32>,
    /// Records to write.
    pub records: Vec<PushRecord>,
    /// Records to delete for good.
    #[serde(default)]
    pub purges: Vec<Purge>,
    /// List spaces to delete with all their records (owner only).
    #[serde(default)]
    pub delete_spaces: Vec<String>,
    /// A UUID the app gives a push it may have to ask about (`PullRequest.pushed`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub push_id: Option<String>,
}

/// One entry of `PushResponse.accepted`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Accepted {
    /// Its space.
    pub space_id: String,
    /// Its ID.
    pub id: String,
    /// The seq the server gave it.
    pub seq: u64,
}

/// `PushResponse`, in the order `push` (server `sync.ts`) and its route build it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PushResponse {
    /// Written records.
    pub accepted: Vec<Accepted>,
    /// Records and purges whose base_seq was stale, with their current server version.
    pub conflicts: Vec<ServerRecord>,
    /// Purged records.
    pub purged: Vec<PurgedRecord>,
    /// Spaces this push deleted, and spaces of pushed records that were already deleted.
    pub deleted_spaces: Vec<String>,
    /// Spaces whose deletion or purges this push skipped.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub refused: Option<Vec<String>>,
    /// Spaces whose records would take their owner past the record quota.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub full: Option<Vec<String>>,
    /// Lists whose records this push left out because their owner's plan doesn't sync (the
    /// route adds it after `push`'s answer, so it comes last).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paused: Option<Vec<String>>,
}

/// `ForgetRecordSchema`: a record under a legacy derived ID to delete for good.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ForgetRecord {
    /// Its space.
    pub space_id: String,
    /// Its ID.
    pub id: String,
    /// The seq seen.
    pub seq: u64,
}

/// `ForgetRequestSchema`: POST /api/sync/forget.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ForgetRequest {
    /// `SYNC_PROTOCOL`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub protocol: Option<u32>,
    /// Records to forget.
    pub records: Vec<ForgetRecord>,
    /// Also delete the personal space's tombstones under legacy IDs up to this seq.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tombstones: Option<u64>,
}

/// One entry of `ForgetResponse.forgotten`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Forgotten {
    /// Its space.
    pub space_id: String,
    /// Its ID.
    pub id: String,
}

/// `ForgetResponse`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ForgetResponse {
    /// Gone now.
    pub forgotten: Vec<Forgotten>,
    /// Written since the seq given: their current version.
    pub conflicts: Vec<ServerRecord>,
}
