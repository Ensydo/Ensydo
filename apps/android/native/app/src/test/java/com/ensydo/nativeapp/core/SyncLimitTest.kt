package com.ensydo.nativeapp.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The server's code as the limit it names (the web's `syncLimitNotice`), and how long it shows. */
class SyncLimitTest {
    // @feature:sync.limits
    @Test
    fun theServersLimits() {
        assertEquals(SyncLimit.Storage, syncLimit("storage_full"))
        assertEquals(SyncLimit.Lists, syncLimit("too_many_lists"))
        assertEquals(SyncLimit.Writes, syncLimit("too_many_writes"))
        // Lists a sync left out because only a shared list's owner is full (the core's `leftOut`).
        assertEquals(SyncLimit.SharedStorage, syncLimit("shared_storage_full"))
        // Single changes the server refused while everything else synced.
        assertEquals(SyncLimit.Refused, syncLimit("changes_refused"))
    }

    // @feature:sync.update-required
    @Test
    fun anOldVersion() {
        assertEquals(SyncLimit.Update, syncLimit("update"))
    }

    // @feature:sync.limits
    @Test
    fun otherCodesAreNone() {
        assertNull(syncLimit(null))
        assertNull(syncLimit(""))
        assertNull(syncLimit("forbidden"))
        // The error's text is never read for a code.
        assertNull(syncLimit("HTTP 413 storage_full"))
    }

    // @feature:sync.limits
    @Test
    fun aLimitStaysThroughRetriesUntilASyncGetsThrough() {
        var shown: SyncLimit? = null
        fun status(status: String, code: String? = null) {
            shown = nextSyncLimit(shown, status, code)
        }
        status("error", "storage_full")
        assertEquals(SyncLimit.Storage, shown)
        // The retry's syncing, and a retry that fails offline: still the limit.
        status("syncing")
        assertEquals(SyncLimit.Storage, shown)
        status("error")
        assertEquals(SyncLimit.Storage, shown)
        // Another limit takes its place.
        status("error", "too_many_writes")
        assertEquals(SyncLimit.Writes, shown)
        // A sync that got everything through clears it.
        status("syncing")
        status("idle")
        assertNull(shown)
    }

    // @feature:sync.update-required
    @Test
    fun updateStaysUntilASyncGetsThrough() {
        assertEquals(SyncLimit.Update, nextSyncLimit(null, "error", "update"))
        assertEquals(SyncLimit.Update, nextSyncLimit(SyncLimit.Update, "syncing", null))
        assertNull(nextSyncLimit(SyncLimit.Update, "idle", null))
    }

    // Closed, the banner stays closed while syncs keep running into the same limit; another limit shows.
    // @feature:sync.limits
    @Test
    fun aClosedBannerStaysClosedForItsLimit() {
        val closed = ClosedLimit()
        assertFalse(closed.closes(SyncLimit.Storage))
        closed.close(SyncLimit.Storage)
        assertTrue(closed.closes(SyncLimit.Storage))
        assertFalse(closed.closes(SyncLimit.SharedStorage))
        assertFalse(closed.closes(null))
    }
}
