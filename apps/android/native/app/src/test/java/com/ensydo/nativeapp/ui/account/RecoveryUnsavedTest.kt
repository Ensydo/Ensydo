package com.ensydo.nativeapp.ui.account

import android.app.Application
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.Session
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** A recovery key made here and never saved (434VYjvr): kept over a restart, per account, until one is. */
// @feature:backup.recovery-key
@RunWith(RobolectricTestRunner::class)
class RecoveryUnsavedTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val ada = Session("https://example.org", "ada@example.org", "u1", "token")

    private fun open() = RecoveryUnsaved { app.getSharedPreferences("ensydo", Context.MODE_PRIVATE) }

    @Test
    fun aKeyNotSavedIsAskedForAfterARestart() {
        open().shows("u1")
        // The app was closed under the key.
        val again = open()
        assertTrue(again.of(ada))
        assertFalse(again.of(ada.copy(userId = "u2")))
        assertFalse(again.of(ada.copy(local = true)))
        assertFalse(again.of(null))
        // No key is on screen now, so there's none to have kept.
        again.kept()
        assertTrue(open().of(ada))
        again.saved("u1")
        assertFalse(open().of(ada))
    }

    @Test
    fun theKeyOnScreenIsKept() {
        val keys = open()
        keys.shows("u1")
        keys.kept()
        assertFalse(open().of(ada))
        // Said, not only left out: the old app's mark that's moved in later fills in what isn't there.
        assertTrue(app.getSharedPreferences("ensydo", Context.MODE_PRIVATE).contains(RecoveryUnsaved.KEY + "u1"))
    }
}
