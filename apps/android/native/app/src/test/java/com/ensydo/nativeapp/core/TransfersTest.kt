package com.ensydo.nativeapp.core

import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.nio.file.Files
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The shell's half of the attachment streams: the core's `TransferOp`s, answered as `Answer`s. */
@RunWith(RobolectricTestRunner::class)
class TransfersTest {
    private val root = Files.createTempDirectory("transfers").toFile()
    private val dir = File(root, "transfers")
    private val kept = File(root, "kept")
    private val local = File(root, "local-files")
    private val picked = ByteArray(300) { it.toByte() }
    private var opened = 0

    private class Net : TransferNet {
        var uploaded: ByteArray? = null
        var offline = false
        override fun upload(method: String, path: String, headers: List<Pair<String, String>>, file: File, sent: (Long, Long) -> Unit): HttpResponse {
            if (offline) throw IOException("offline")
            uploaded = file.readBytes()
            sent(file.length(), file.length())
            return HttpResponse(201, """{"ok":true}""".toByteArray())
        }

        override fun download(path: String, headers: List<Pair<String, String>>, file: File): HttpResponse {
            if (path.endsWith("/gone")) return HttpResponse(404, "{}".toByteArray())
            file.writeBytes(byteArrayOf(9, 8, 7))
            return HttpResponse(200, ByteArray(0))
        }
    }

    private val net = Net()
    private val transfers = Transfers(dir, kept, net, local) { uri ->
        when (uri) {
            "content://x/1" -> ByteArrayInputStream(picked).also { opened++ }
            "content://x/3" -> ByteArrayInputStream(picked.reversedArray()).also { opened++ }
            else -> null
        }
    }

    private fun op(json: String, bytes: ByteArray = ByteArray(0)) = transfers.carryOut(JSONObject(json), bytes)

    // @feature:attachments.text-search
    @Test
    fun plaintextStillBeingWrittenGoesWhenTheCoreCloses() {
        dir.mkdirs()
        val other = File(dir, "other.plain").apply { writeText("another core's") }
        op("""{"effect":"transfer","op":"append","file":"t1.plain","bytes":{"${'$'}bytes":[0,3]}}""", byteArrayOf(1, 2, 3))
        assertTrue(File(dir, "t1.plain").exists())
        transfers.close()
        assertFalse(File(dir, "t1.plain").exists())
        assertTrue(other.exists())
    }

    // @feature:attachments.add
    @Test
    fun readsAPickedFileInOrderFromOneStream() {
        val (a, first) = op("""{"effect":"transfer","op":"read","file":"content://x/1","offset":0,"len":100}""")
        assertEquals("chunk", JSONObject(a).getString("answer"))
        assertArrayEquals(picked.copyOfRange(0, 100), first)
        val (_, second) = op("""{"effect":"transfer","op":"read","file":"content://x/1","offset":100,"len":500}""")
        assertArrayEquals(picked.copyOfRange(100, 300), second)
        val (end, none) = op("""{"effect":"transfer","op":"read","file":"content://x/1","offset":300,"len":100}""")
        assertEquals("""{"answer":"chunk","bytes":{"${'$'}bytes":[0,0]}}""", end)
        assertEquals(0, none.size)
        assertEquals(1, opened)
        // A read from elsewhere opens it again at that place.
        val (_, again) = op("""{"effect":"transfer","op":"read","file":"content://x/1","offset":10,"len":5}""")
        assertArrayEquals(picked.copyOfRange(10, 15), again)
        assertEquals(2, opened)
    }

    @Test
    fun twoPickedFilesReadInTurnsKeepTheirOwnStreams() {
        val (_, a1) = op("""{"effect":"transfer","op":"read","file":"content://x/1","offset":0,"len":10}""")
        val (_, b1) = op("""{"effect":"transfer","op":"read","file":"content://x/3","offset":0,"len":10}""")
        val (_, a2) = op("""{"effect":"transfer","op":"read","file":"content://x/1","offset":10,"len":10}""")
        val (_, b2) = op("""{"effect":"transfer","op":"read","file":"content://x/3","offset":10,"len":10}""")
        assertArrayEquals(picked.copyOfRange(0, 20), a1 + a2)
        assertArrayEquals(picked.reversedArray().copyOfRange(0, 20), b1 + b2)
        assertEquals(2, opened)
    }

    @Test
    fun aPickedFileThatIsGoneFails() {
        val (a, _) = op("""{"effect":"transfer","op":"read","file":"content://x/2","offset":0,"len":10}""")
        assertEquals("failed", JSONObject(a).getString("answer"))
    }

    // @feature:attachments.upload-progress
    @Test
    fun appendsUploadsKeepsAndDiscards() {
        val bytes = byteArrayOf(0, 1, 2, 3, 4, 5)
        op("""{"effect":"transfer","op":"append","file":"t1.sealed","bytes":{"${'$'}bytes":[1,3]}}""", bytes)
        op("""{"effect":"transfer","op":"append","file":"t1.sealed","bytes":{"${'$'}bytes":[4,2]}}""", bytes)
        assertArrayEquals(byteArrayOf(1, 2, 3, 4, 5), File(dir, "t1.sealed").readBytes())

        var progress: Triple<String, Long, Long>? = null
        val (a, body) = transfers.carryOut(
            JSONObject("""{"effect":"transfer","op":"upload","file":"t1.sealed","method":"PUT","path":"/files/s/a","headers":[]}"""),
            ByteArray(0),
        ) { t, done, total -> progress = Triple(t, done, total) }
        assertEquals("""{"answer":"response","status":201,"body":{"${'$'}bytes":[0,11]}}""", a)
        assertEquals("""{"ok":true}""", body.decodeToString())
        assertArrayEquals(byteArrayOf(1, 2, 3, 4, 5), net.uploaded)
        assertEquals(Triple("t1", 5L, 5L), progress)

        op("""{"effect":"transfer","op":"keep","file":"t1.sealed","id":"att1"}""")
        assertFalse(File(dir, "t1.sealed").exists())
        assertArrayEquals(byteArrayOf(1, 2, 3, 4, 5), File(kept, "att1.kept").readBytes())

        op("""{"effect":"transfer","op":"discard","file":"att1.kept"}""")
        assertFalse(File(kept, "att1.kept").exists())
    }

    @Test
    fun anUploadOfflineOrOfAMissingFileFailsAsTheCoreTellsThemApart() {
        net.offline = true
        File(dir.apply { mkdirs() }, "t2.sealed").writeBytes(byteArrayOf(1))
        val (offline, _) = op("""{"effect":"transfer","op":"upload","file":"t2.sealed","method":"PUT","path":"/p","headers":[]}""")
        assertEquals("failed", JSONObject(offline).getString("answer"))
        val (missing, _) = op("""{"effect":"transfer","op":"upload","file":"nope.kept","method":"PUT","path":"/p","headers":[]}""")
        assertEquals("fileFailed", JSONObject(missing).getString("answer"))
    }

    // @feature:attachments.viewer
    @Test
    fun downloadsIntoAFileAndReadsItBack() {
        val (a, _) = op("""{"effect":"transfer","op":"download","path":"/files/s/a","headers":[],"file":"t3.sealed"}""")
        assertEquals("""{"answer":"response","status":200,"body":{"${'$'}bytes":[0,0]}}""", a)
        val (_, back) = op("""{"effect":"transfer","op":"read","file":"t3.sealed","offset":1,"len":10}""")
        assertArrayEquals(byteArrayOf(8, 7), back)
        val (gone, _) = op("""{"effect":"transfer","op":"download","path":"/files/s/gone","headers":[],"file":"t4.sealed"}""")
        assertEquals(404, JSONObject(gone).getInt("status"))
        assertFalse(File(dir, "t4.sealed").exists())
    }

    @Test(expected = IllegalArgumentException::class)
    fun aNameNeverLeavesItsDirectory() {
        op("""{"effect":"transfer","op":"discard","file":"../secret"}""")
    }

    @Test
    fun parsesTheFilesNotes() {
        val done = FilesNote.parse(
            JSONObject("""{"effect":"files","op":"done","call":{"call":"attach","item":"t","transfer":"x"},"result":{"outcome":"attached","id":"a1"}}"""),
        ) as FilesNote.Done
        assertEquals(listOf("attach", "t", "x", "a1", "attached"), listOf(done.call, done.item, done.transfer, done.id, done.outcome))
        val failed = FilesNote.parse(
            JSONObject("""{"effect":"files","op":"done","call":{"call":"remove","item":"t","id":"a2"},"result":{"outcome":"failed","code":"not_found"}}"""),
        ) as FilesNote.Done
        assertEquals(listOf("a2", "not_found"), listOf(failed.id, failed.code))
        assertEquals(FilesNote.Sealed("x", 1, 10), FilesNote.parse(JSONObject("""{"op":"progress","transfer":"x","done":1,"total":10}""")))
        assertTrue(FilesNote.parse(JSONObject("""{"op":"other"}""")) == null)
    }

    // @feature:attachments.add
    @Test
    fun aLocalProfilesFileIsStoredOutOfTheCacheCopiedReadAndDiscarded() {
        op("""{"op":"append","file":"t1.sealed","bytes":{"${'$'}bytes":[0,3]}}""", byteArrayOf(1, 2, 3))
        val progress = mutableListOf<Triple<String, Long, Long>>()
        val (stored, _) = transfers.carryOut(JSONObject("""{"op":"store","file":"t1.sealed","to":"a.local"}"""), ByteArray(0)) { t, done, total ->
            progress += Triple(t, done, total)
        }
        assertEquals("done", JSONObject(stored).getString("answer"))
        // Stored is the whole way for a local profile: the row's ring is full, as for a finished upload.
        assertEquals(listOf(Triple("t1", 3L, 3L)), progress)
        assertFalse(File(dir, "t1.sealed").exists())
        assertArrayEquals(byteArrayOf(1, 2, 3), File(local, "a.local").readBytes())
        // A task's copy under a new id: its own file.
        val (copied, _) = op("""{"op":"copy","file":"a.local","to":"b.local"}""")
        assertEquals("done", JSONObject(copied).getString("answer"))
        val (_, read) = op("""{"op":"read","file":"b.local","offset":1,"len":10}""")
        assertArrayEquals(byteArrayOf(2, 3), read)
        op("""{"op":"discard","file":"a.local"}""")
        assertFalse(File(local, "a.local").exists())
        assertTrue(File(local, "b.local").exists())
        // One that isn't there fails, and nothing is made.
        val (gone, _) = op("""{"op":"copy","file":"a.local","to":"c.local"}""")
        assertEquals("failed", JSONObject(gone).getString("answer"))
        assertFalse(File(local, "c.local").exists())
    }

    // @feature:backup.include-attachments
    @Test
    fun parsesTheBackupsFileNotes() {
        val listed = FilesNote.parse(
            JSONObject("""{"op":"done","call":{"call":"backupFiles","transfer":"b"},"result":{"outcome":"backupFiles","files":[{"space":"s","id":"i","item":"t"}],"missing":2}}"""),
        ) as FilesNote.Done
        assertEquals(listOf(com.ensydo.nativeapp.backup.BackupZip.FileEntry("s", "i", "t")), listed.backupFiles)
        assertEquals(listOf("b", "2"), listOf(listed.transfer, listed.missing.toString()))
        val restored = FilesNote.parse(
            JSONObject("""{"op":"done","call":{"call":"restoreBackupFile","transfer":"r","id":"i"},"result":{"outcome":"backupFileRestored","kept":true,"uploaded":false}}"""),
        ) as FilesNote.Done
        assertEquals(listOf(true, false), listOf(restored.kept, restored.uploaded))
    }

    /** A moved profile's stored files, once in the account: this device's kept copies, byte for byte. */
    // @feature:sync.start
    @Test
    fun storedFilesBecomeKeptCopies() {
        val gone = File(root, "none")
        assertEquals(emptyList<String>(), Transfers.storedIn(gone))
        local.mkdirs()
        File(local, "b.local").writeBytes(byteArrayOf(1, 2, 3))
        File(local, "a.local").writeBytes(byteArrayOf(4))
        File(local, "c.local").writeBytes(byteArrayOf(5))
        assertEquals(listOf("a", "b", "c"), Transfers.storedIn(local).sorted())
        Transfers.storedToKept(local, kept, listOf("a", "b", "missing", "../dir"))
        assertEquals(listOf("c"), Transfers.storedIn(local))
        assertArrayEquals(byteArrayOf(1, 2, 3), File(kept, "b.kept").readBytes())
        assertArrayEquals(byteArrayOf(4), File(kept, "a.kept").readBytes())
        // Not a directory that can be listed: said, never taken for none.
        assertTrue(runCatching { Transfers.storedIn(File(kept, "a.kept")) }.isFailure)
    }

    /** Before the server copy goes: the kept copies leave the cache, and what's in neither place is counted. */
    // @feature:billing.trial
    @Test
    fun heldCopiesLeaveTheCache() {
        val held = File(root, "held-files")
        kept.mkdirs()
        File(kept, "a.kept").writeBytes(byteArrayOf(1, 2))
        File(kept, "other.kept").writeBytes(byteArrayOf(3))
        assertEquals(1, Transfers.hold(kept, held, listOf("a.kept", "lacking.kept")))
        assertArrayEquals(byteArrayOf(1, 2), File(held, "a.kept").readBytes())
        assertEquals(listOf("other.kept"), kept.list()!!.toList())
        // Again: the one held already stays, the one fetched since goes there too.
        File(kept, "lacking.kept").writeBytes(byteArrayOf(4))
        assertEquals(0, Transfers.hold(kept, held, listOf("a.kept", "lacking.kept")))
        assertArrayEquals(byteArrayOf(1, 2), File(held, "a.kept").readBytes())
        assertArrayEquals(byteArrayOf(4), File(held, "lacking.kept").readBytes())
        // A name that isn't one is lacking, never a path.
        assertEquals(1, Transfers.hold(kept, held, listOf("../a.kept")))
    }

    // @feature:sync.start
    @Test
    fun readsHowManyMovedFilesAreLeft() {
        val end = FilesNote.parse(JSONObject("""{"op":"done","call":{"call":"moveFiles","transfer":"m"},"result":{"outcome":"filesMoved","uploaded":2,"left":1}}""")) as FilesNote.Done
        assertEquals("filesMoved" to 1, end.outcome to end.left)
        assertEquals("m", end.transfer)
    }
}
