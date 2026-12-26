package com.ensydo.nativeapp.capture

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.reminders.Notices
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.shared.Vault
import java.io.File
import java.util.concurrent.CountDownLatch
import javax.crypto.KeyGenerator
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** What's typed over other apps, between the card and the core: sealed, for its own account, once. */
@RunWith(RobolectricTestRunner::class)
class QuickAddsTest {
    private val c: Context = ApplicationProvider.getApplicationContext()
    private val sent = mutableListOf<String>()

    private val app = object : ReminderActions.Live {
        override fun reminder(event: JSONObject) = Unit
        override fun quick(id: String, user: String, event: JSONObject) {
            synchronized(sent) { sent += id }
        }
    }

    @Before
    fun setUp() {
        newKey()
        WorkManagerTestInitHelper.initializeTestWorkManager(c)
        off { Notices.clear(c) }
        signIn("anna")
    }

    @After
    fun tearDown() {
        ReminderActions.live = null
        ReminderActions.liveClosed()
        off { QuickAdds.clear(c) }
    }

    private fun newKey() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
    }

    private fun <T> off(work: () -> T): T {
        var out: Result<T>? = null
        Thread { out = runCatching(work) }.apply { start() }.join()
        return out!!.getOrThrow()
    }

    private fun signIn(user: String) = off { DeviceKeys(c).save(Session("https://example.com", "$user@example.com", user, "token")) }

    private fun add(title: String, at: Long = 1) = off { QuickAdds.add(c, title, "", "", at) }

    private fun waiting() = off { QuickAdds.waiting(c) }

    /** Everything the app keeps on disk, as text. */
    private fun disk() = File(c.applicationInfo.dataDir).walk().filter { it.isFile }.joinToString("\n") { it.readText() }

    // @feature:capture.quick-add-over-apps
    @Test
    fun itsTheCoresEventSealedOnDisk() {
        assertEquals(QuickAdds.Kept.Kept, off { QuickAdds.add(c, "Second secret", "more", "https://example.com/a", 9) })
        add("First", at = 3)
        val (first, second) = waiting()
        assertEquals("First", first.event.getString("title"))
        assertFalse(first.event.has("body") || first.event.has("link"))
        val e = second.event
        assertEquals(listOf("add", "quick", "Second secret", "more", "https://example.com/a", second.id), listOf("feature", "event", "title", "body", "link", "id").map(e::getString))
        assertEquals(9, e.getLong("now"))
        assertFalse(disk().contains("Second secret"))
    }

    // @feature:capture.quick-add-over-apps
    @Test
    fun aKeystoreThatCantSealKeepsNothing() {
        // A key AES-GCM refuses.
        Vault.testKey = javax.crypto.spec.SecretKeySpec(ByteArray(5), "AES")
        val kept = runCatching { add("A secret") }.getOrNull()
        assertTrue("$kept", kept != QuickAdds.Kept.Kept)
        assertFalse(off { QuickAdds.any(c) })
        assertFalse(disk().contains("A secret"))
    }

    // @feature:capture.quick-add-over-apps
    @Test
    fun signingOutTakesThemAway() {
        add("Buy milk")
        off {
            DeviceKeys(c).forget()
            Notices.clear(c)
        }
        assertFalse(off { QuickAdds.any(c) })
        assertEquals(QuickAdds.Kept.SignedOut, add("Too late"))
        assertFalse(off { QuickAdds.any(c) })
    }

    /** One on its way to the disk while the account signs out is cleared with the rest, or not kept. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun oneSavedWhileSigningOutIsntLeftBehind() {
        repeat(20) {
            signIn("anna")
            val go = CountDownLatch(1)
            val typing = Thread {
                go.await()
                repeat(5) { QuickAdds.add(c, "Buy milk", "", "", 1) }
            }.apply { start() }
            off {
                go.countDown()
                DeviceKeys(c).forget()
                Notices.clear(c)
            }
            typing.join()
            assertFalse(off { QuickAdds.any(c) })
        }
    }

    // @feature:capture.quick-add-over-apps
    @Test
    fun anotherAccountNeverGetsIt() {
        add("Anna's")
        signIn("ben")
        assertTrue(waiting().isEmpty())
        assertFalse(off { QuickAdds.any(c) })
        ReminderActions.live = app
        off { ReminderActions.write(c) }
        assertTrue(sent.isEmpty())
    }

    /** A backup of another phone, a lost Keystore key: it can never be opened again. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun oneThisPhonesKeyCantOpenGoes() {
        add("Buy milk")
        newKey()
        signIn("anna")
        assertTrue(waiting().isEmpty())
        assertFalse(off { QuickAdds.any(c) })
    }

    /** The app's core gets each once, and it's on disk until it's written; one not written is sent again. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun itsOnDiskUntilTheAppsCoreWroteIt() {
        ReminderActions.live = app
        add("Buy milk")
        val id = waiting().single().id
        off { ReminderActions.write(c) }
        off { ReminderActions.write(c) }
        assertEquals(listOf(id), sent)
        ReminderActions.quickEnded(id, written = false)
        off { ReminderActions.write(c) }
        assertEquals(listOf(id, id), sent)
        assertEquals(1, waiting().size)
        ReminderActions.quickEnded(id, written = true)
        val end = System.currentTimeMillis() + 5_000
        while (waiting().isNotEmpty()) {
            check(System.currentTimeMillis() < end) { "timed out" }
            Thread.sleep(10)
        }
    }

    /** The app closed before it wrote it: the next run sends it again. */
    // @feature:capture.quick-add-over-apps
    @Test
    fun anAppThatClosedLeavesItForTheNext() {
        ReminderActions.live = app
        add("Buy milk")
        off { ReminderActions.write(c) }
        ReminderActions.liveClosed()
        off { ReminderActions.write(c) }
        assertEquals(2, sent.size)
    }
}
