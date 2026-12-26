package com.ensydo.nativeapp.ui

import org.junit.Assert.assertEquals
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
        assertEquals(SyncShown.Error, sync("error", "http_500"))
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
    }

    // @feature:account.menu
    @Test
    fun serverWithoutItsScheme() {
        assertEquals("app.ensydo.com", AccountView.of("a@b.c", "https://app.ensydo.com/", "idle", null, "system").server)
    }
}
