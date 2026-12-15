package com.ensydo.app

import com.ensydo.shared.Vault
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.nio.file.Files
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

// Robolectric for Android's org.json.
@RunWith(RobolectricTestRunner::class)
class PendingSharesTest {

    private lateinit var dir: File
    private lateinit var shares: PendingShares

    @Before
    fun setUp() {
        dir = File(Files.createTempDirectory("shares").toFile(), "shared")
        shares = PendingShares(dir)
        Vault.testKey = AppTest.testVaultKey()
    }

    @After
    fun tearDown() {
        dir.parentFile!!.deleteRecursively()
    }

    private fun incoming(name: String, text: String, type: String? = "text/plain") =
        PendingShares.Incoming(name, type) { ByteArrayInputStream(text.toByteArray()) }

    @Test
    fun emptyWithoutAFile() {
        assertEquals(0, shares.read().length())
    }

    @Test
    fun addCopiesFilesAndListsThem() {
        val id = shares.add("Title", "Text", listOf(incoming("a.txt", "hello"), incoming("a.txt", "world", null)))
        assertNotNull(id)
        val all = shares.read()
        assertEquals(1, all.length())
        val e = all.getJSONObject(0)
        assertEquals(id, e.getString("id"))
        assertEquals("Title", e.getString("title"))
        assertEquals("Text", e.getString("text"))
        assertTrue(e.isNull("taskId"))
        val files = e.getJSONArray("files")
        assertEquals(2, files.length())
        val first = files.getJSONObject(0)
        val second = files.getJSONObject(1)
        // Same name twice: numbered, both kept.
        assertTrue(first.getString("path").endsWith("/$id/0-a.txt"))
        assertTrue(second.getString("path").endsWith("/$id/1-a.txt"))
        assertEquals("hello", File(first.getString("path")).readText())
        assertEquals("world", File(second.getString("path")).readText())
        assertEquals("a.txt", first.getString("name"))
        assertEquals("text/plain", first.getString("type"))
        assertEquals("application/octet-stream", second.getString("type"))
        assertEquals(5, first.getLong("size"))
    }

    @Test
    fun unreadableFilesAreLeftOut() {
        val broken = PendingShares.Incoming("b", null) { throw IOException("gone") }
        val missing = PendingShares.Incoming("c", null) { null }
        shares.add("", "", listOf(broken, incoming("ok.txt", "x"), missing))
        val files = shares.read().getJSONObject(0).getJSONArray("files")
        assertEquals(1, files.length())
        assertEquals("ok.txt", files.getJSONObject(0).getString("name"))
    }

    @Test
    fun noShareWhenNoFileCouldBeRead() {
        val id = shares.add("", "", listOf(PendingShares.Incoming("b", null) { null }))
        assertNull(id)
        assertEquals(0, shares.read().length())
        assertEquals(emptyList<String>(), dir.list()!!.toList())
    }

    @Test
    fun setTaskMarksOnlyThatShare() {
        val a = shares.add("a", "", listOf(incoming("a", "1")))!!
        val b = shares.add("b", "", listOf(incoming("b", "2")))!!
        shares.setTask(a, "task-1")
        val all = shares.read()
        assertEquals("task-1", all.getJSONObject(0).getString("taskId"))
        assertEquals(b, all.getJSONObject(1).getString("id"))
        assertTrue(all.getJSONObject(1).isNull("taskId"))
    }

    @Test
    fun fileDoneDeletesTheFileThenTheShare() {
        val id = shares.add("t", "", listOf(incoming("a", "1"), incoming("b", "2")))!!
        val files = shares.read().getJSONObject(0).getJSONArray("files")
        val pathA = files.getJSONObject(0).getString("path")
        val pathB = files.getJSONObject(1).getString("path")

        shares.fileDone(id, pathA)
        assertFalse(File(pathA).exists())
        assertTrue(File(pathB).exists())
        val left = shares.read().getJSONObject(0).getJSONArray("files")
        assertEquals(1, left.length())
        assertEquals(pathB, left.getJSONObject(0).getString("path"))

        shares.fileDone(id, pathB)
        assertEquals(0, shares.read().length())
        assertFalse(File(dir, id).exists())
    }

    @Test
    fun fileDoneLeavesOtherSharesAlone() {
        val a = shares.add("a", "", listOf(incoming("a", "1")))!!
        val b = shares.add("b", "", listOf(incoming("b", "2")))!!
        val pathA = shares.read().getJSONObject(0).getJSONArray("files").getJSONObject(0).getString("path")
        shares.fileDone(a, pathA)
        val all = shares.read()
        assertEquals(1, all.length())
        assertEquals(b, all.getJSONObject(0).getString("id"))
    }

    @Test
    fun brokenListReadsAsEmpty() {
        dir.mkdirs()
        File(dir, "pending.json").writeText("{not json")
        var logged = false
        shares.onError = { _, _ -> logged = true }
        assertEquals(0, shares.read().length())
        assertTrue(logged)
        // And the next share replaces it.
        shares.add("t", "", listOf(incoming("a", "1")))
        assertEquals("t", (shares.read().get(0) as JSONObject).getString("title"))
    }

    @Test
    fun safeNameReplacesOddCharactersAndKeepsTheEnd() {
        assertEquals("a_b_c.txt", PendingShares.safeName("a/b:c.txt"))
        assertEquals("Foto 1 _2__.jpg", PendingShares.safeName("Foto 1 (2)?.jpg"))
        val long = "x".repeat(150) + ".pdf"
        assertEquals(100, PendingShares.safeName(long).length)
        assertTrue(PendingShares.safeName(long).endsWith(".pdf"))
    }

    @Test
    fun theListIsSealedByTheKeystoreAndAListFromBeforeStillReads() {
        val id = shares.add("Secret trip", "Secret notes", listOf(PendingShares.Incoming("a.txt", "text/plain") { ByteArrayInputStream("x".toByteArray()) }))!!
        val stored = File(dir, "pending.json").readText()
        assertTrue(stored.startsWith("ks1:"))
        assertFalse(stored.contains("Secret"))
        assertEquals("Secret trip", shares.read().getJSONObject(0).getString("title"))
        // Written by a build from before: plain, read as it is, sealed at the next change.
        File(dir, "pending.json").writeText(shares.read().toString())
        assertEquals(id, shares.read().getJSONObject(0).getString("id"))
        shares.setTask(id, "t1")
        assertTrue(File(dir, "pending.json").readText().startsWith("ks1:"))
        assertEquals("t1", shares.read().getJSONObject(0).getString("taskId"))
    }

    @Test
    fun aKeystoreFailureNeverDropsTheList() {
        val id = shares.add("Trip", "", listOf(PendingShares.Incoming("a.txt", "text/plain") { ByteArrayInputStream("x".toByteArray()) }))!!
        val before = File(dir, "pending.json").readText()
        // The Keystore's key can't be used (not Gone: failing): changing the list fails
        Vault.testKey = javax.crypto.spec.SecretKeySpec(ByteArray(7), "AES")
        try {
            shares.setTask(id, "t1")
        } catch (_: Exception) {
            // refused
        }
        assertEquals(before, File(dir, "pending.json").readText())
    }
}
