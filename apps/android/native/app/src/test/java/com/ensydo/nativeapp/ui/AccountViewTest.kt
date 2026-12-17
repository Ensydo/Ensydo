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

    // @feature:account.menu
    @Test
    fun serverWithoutItsScheme() {
        assertEquals("app.ensydo.com", AccountView.of("a@b.c", "https://app.ensydo.com/", "idle", null, "system").server)
    }
}
