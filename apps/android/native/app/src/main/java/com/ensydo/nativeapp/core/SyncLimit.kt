package com.ensydo.nativeapp.core

/**
 * A sync one of the server's limits held back (its quotas), or one the server refused because
 * this version is too old (HTTP 426): the web's `syncLimitNotice` (apps/web/src/lib/sync-limit.ts).
 * The changes stay on the device either way.
 */
enum class SyncLimit { Storage, SharedStorage, Lists, Writes, Refused, Update }

/**
 * The limit the server's code names (the core's sync status `code`, `HttpError.code` on the web),
 * or null for other codes and none.
 */
fun syncLimit(code: String?): SyncLimit? = when (code) {
    "storage_full" -> SyncLimit.Storage
    // Only a shared list's owner is at the limit (the core's `leftOut`, the web's storageFullNotice).
    "shared_storage_full" -> SyncLimit.SharedStorage
    "too_many_lists" -> SyncLimit.Lists
    "too_many_writes" -> SyncLimit.Writes
    // The server refused single changes, everything else synced (the core's `leftOut`).
    "changes_refused" -> SyncLimit.Refused
    // The server no longer syncs with this build (SYNC_PROTOCOL; HTTP 426).
    "update" -> SyncLimit.Update
    else -> null
}

/**
 * The limit shown after a sync status, as the web keeps its banner: a refusal for a limit shows
 * it, a sync that got everything through (`idle`) clears it, and anything between (the retries'
 * `syncing`, a failure for another reason, offline) keeps the last one.
 */
fun nextSyncLimit(shown: SyncLimit?, status: String, code: String?): SyncLimit? = when (status) {
    "idle" -> null
    "error" -> syncLimit(code) ?: shown
    else -> shown
}

/**
 * Which limit's banner the user closed (its ×): it stays closed while syncs keep running into the
 * same limit (a full account's lists are left out at every sync), and comes back only for another
 * one.
 */
class ClosedLimit {
    private var closed: SyncLimit? = null

    /** The banner of [limit] was closed. */
    fun close(limit: SyncLimit?) {
        closed = limit
    }

    /** Whether [limit]'s banner stays closed. */
    fun closes(limit: SyncLimit?): Boolean = limit != null && limit == closed
}
