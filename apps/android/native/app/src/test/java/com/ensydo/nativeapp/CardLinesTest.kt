package com.ensydo.nativeapp

import com.ensydo.shared.Vault
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File
import java.util.concurrent.Executors
import javax.crypto.KeyGenerator

/** What's typed on a card and not added yet: sealed on the device, gone once added or signed out. */
// @feature:tasks.open-details
@RunWith(RobolectricTestRunner::class)
class CardLinesTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val io = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val file = File.createTempFile("card", "lines").also { it.delete() }

    @Before
    fun setUp() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
    }

    @After
    fun tearDown() {
        scope.cancel()
        io.close()
        file.delete()
        Vault.testKey = null
    }

    private fun store() = CardLines({ file }, scope, io)
    private fun written() = runBlocking { withContext(io) {} }
    private fun reopened() = store().also { it.load(); written() }.value.value

    @Test
    fun aLineOutlivesTheProcessSealed() {
        store().run {
            save("checklist:t1", "Butter")
            save("subtask:t2", "Pack")
        }
        written()
        assertTrue(Vault.isSealed(file.readText()))
        assertFalse("Butter" in file.readText())
        assertEquals(mapOf("checklist:t1" to "Butter", "subtask:t2" to "Pack"), reopened())
    }

    @Test
    fun addedItsGone() {
        store().run {
            save("checklist:t1", "Butter")
            save("checklist:t1", "")
        }
        written()
        assertFalse(file.exists())
    }

    /** Signed out: the file goes, and a card of that account still open writes nothing more. */
    @Test
    fun signingOutDropsThemAndTheOldAccountsCards() {
        val s = store()
        val before = s.account
        s.save("checklist:t1", "Butter", before)
        s.signedOut()
        s.save("checklist:t1", "Butter and", before)
        written()
        assertEquals(emptyMap<String, String>(), s.value.value)
        assertFalse(file.exists())
        assertEquals(emptyMap<String, String>(), reopened())
    }

    /** Signed out, or added, before the file was read: that doesn't bring it back. */
    @Test
    fun aReadThatComesLateBringsNothingBack() {
        store().run {
            save("checklist:t1", "Butter")
            save("subtask:t2", "Pack")
        }
        written()
        val added = store()
        val out = store()
        // (Both read only after this block: the file has one thread.)
        runBlocking {
            withContext(io) {
                added.load()
                added.save("checklist:t1", "")
            }
        }
        written()
        assertEquals(mapOf("subtask:t2" to "Pack"), added.value.value)
        runBlocking {
            withContext(io) {
                out.load()
                out.signedOut()
            }
        }
        written()
        assertEquals(emptyMap<String, String>(), out.value.value)
        assertFalse(file.exists())
    }

    /** An account's store set aside comes back while the app runs (core/Aside.kt): its lines are there, and the next one keeps them. */
    // @feature:app.lost-key
    @Test
    fun linesThatComeBackWithTheirStoreAreReadAgain() {
        val s = store()
        s.save("checklist:t1", "Butter")
        written()
        val aside = file.readBytes()
        s.signedOut()
        written()
        file.writeBytes(aside)
        s.load()
        written()
        s.save("subtask:t2", "Pack")
        written()
        assertEquals(mapOf("checklist:t1" to "Butter", "subtask:t2" to "Pack"), reopened())
    }

    /** Killed while a store was set aside: read at the start, before that ended and took the file along, its lines aren't the next one's. */
    // @feature:app.lost-key
    @Test
    fun linesThatWentWithTheirStoreAreNotKept() {
        store().save("checklist:", "Butter")
        written()
        val s = store()
        s.load()
        written()
        file.delete()
        // (Read again before any store opens, so before a card can save: AppViewModel.begin.)
        s.load()
        written()
        s.save("subtask:t2", "Pack")
        written()
        assertEquals(mapOf("subtask:t2" to "Pack"), s.value.value)
        assertEquals(mapOf("subtask:t2" to "Pack"), reopened())
    }

    @Test
    fun withoutAKeyNothingIsWritten() {
        Vault.testKey = javax.crypto.spec.SecretKeySpec(ByteArray(3), "AES")
        store().save("checklist:t1", "Butter")
        written()
        assertFalse(file.exists())
    }
}
