package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.core.AccountNote
import com.ensydo.nativeapp.unlockSyncError
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The account sheet's view of the app's state: the sync engine's status as the web's card's four. */
class AccountViewTest {
    private fun sync(status: String, error: String? = null) =
        AccountView.of("ada@example.com", "https://app.ensydo.com/", status, error, ThemeChoice.SYSTEM).sync

    // @feature:account.menu
    @Test
    fun syncAsTheCardSaysIt() {
        assertEquals(SyncShown.Synced, sync("idle"))
        assertEquals(SyncShown.Syncing, sync("syncing"))
        assertEquals(SyncShown.Offline, sync("error", "offline"))
        assertEquals(SyncShown.Error, sync("error", "http_400"))
    }

    // Offline as the web's sync loop tells it: no network, a locked engine, the server failing for now.
    // @feature:sync.status
    @Test
    fun offlineAsTheWebTellsIt() {
        assertEquals(SyncShown.Offline, sync("error", "Locked"))
        assertEquals(SyncShown.Offline, sync("error", "HTTP 503"))
        assertEquals(SyncShown.Offline, sync("error", "HTTP 502 bad_gateway"))
        assertEquals(SyncShown.Error, sync("error", "HTTP 413 storage_full"))
        assertEquals(SyncShown.Error, sync("error", "HTTP 426 update_required"))
        assertEquals(SyncShown.Error, sync("error", null))
        // An account call's code for a bodiless 5xx, as the engine's message for one.
        assertEquals(SyncShown.Offline, sync("error", "http_500"))
        assertEquals(SyncShown.Offline, sync("error", "http_502"))
    }

    // A server outage at a cold start (the unlock answered 5xx, with or without a code of its own):
    // offline and no dot on Browse, as the web's engine, still locked, fails its sync with LockedError.
    // @feature:sync.status
    @Test
    fun anUnlockTheServerFailedIsOffline() {
        for (note in listOf(
            AccountNote.Failed("http_502", status = 502),
            AccountNote.Failed("internal", status = 500),
            AccountNote.Failed("maintenance", status = 503),
            AccountNote.Failed("unreachable"),
        )) {
            val error = unlockSyncError(note)
            assertEquals(SyncShown.Offline, sync("error", error))
            assertFalse(syncFailed(false, "error", error))
        }
        // Refused by the server for itself (4xx): it failed, the dot shows.
        val refused = unlockSyncError(AccountNote.Failed("too_many_attempts", status = 429))
        assertEquals(SyncShown.Error, sync("error", refused))
        assertTrue(syncFailed(false, "error", refused))
    }

    // @feature:account.menu
    @Test
    fun serverWithoutItsScheme() {
        assertEquals("app.ensydo.com", AccountView.of("a@b.c", "https://app.ensydo.com/", "idle", null, "system").server)
    }
}
