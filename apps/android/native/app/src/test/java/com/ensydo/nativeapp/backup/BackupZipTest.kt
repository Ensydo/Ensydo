package com.ensydo.nativeapp.backup

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.file.Files
import java.util.zip.CRC32
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The backup's zip container: what the app writes reads back, and anything else is refused (the web's `readBackup`). */
// @feature:backup.download
// @feature:backup.restore
class BackupZipTest {
    private val dir = Files.createTempDirectory("backup").toFile()
    private val manifest = File(dir, "m.json")
    private val records = File(dir, "r.msgpack")
    private val zip = File(dir, "b.zip")
    private val U1 = "00000000-0000-4000-8000-000000000001"
    private val U2 = "00000000-0000-4000-8000-000000000002"
    private val U3 = "00000000-0000-4000-8000-000000000003"
    private val m = """{"format":"ensydo-backup"}""".toByteArray()
    private val r = ByteArray(5000) { (it * 7).toByte() }

    private fun read() = BackupZip.read(zip, File(dir, "out-m"), File(dir, "out-r"))

    private fun refused(bytes: ByteArray) {
        zip.writeBytes(bytes)
        assertThrows(BackupZip.NotABackup::class.java) { read() }
    }

    @Test
    fun whatTheAppWritesReadsBack() {
        manifest.writeBytes(m)
        records.writeBytes(r)
        val out = ByteArrayOutputStream()
        val size = BackupZip.write(out, manifest, records, 1_797_332_400_000L).bytes
        assertEquals(out.size().toLong(), size)
        BackupZip.copyIn(ByteArrayInputStream(out.toByteArray()), zip)
        assertEquals(0, read())
        assertArrayEquals(m, File(dir, "out-m").readBytes())
        assertArrayEquals(r, File(dir, "out-r").readBytes())
    }

    @Test
    fun theWebsZipWithItsSizesAfterEachEntryAndAttachmentsAfterTheRecordsReads() {
        zip.writeBytes(Zip().add("backup.json", m, descriptor = true).add("records.msgpack", r, descriptor = true).add("files/s/i/a", byteArrayOf(1, 2), descriptor = true).bytes())
        // Its attachments are counted.
        assertEquals(1, read())
        assertArrayEquals(m, File(dir, "out-m").readBytes())
        assertArrayEquals(r, File(dir, "out-r").readBytes())
    }

    // @feature:backup.download
    @Test
    fun aBackupThatFailsLeavesThePickedFileAsItWas() {
        manifest.writeBytes(m)
        records.writeBytes(r)
        val picked = File(dir, "picked.zip").apply { writeBytes(byteArrayOf(9, 9, 9)) }
        val temp = File(dir, "tmp/b.zip")
        // The zip fails half-way: the picked file (an earlier backup) isn't opened, let alone emptied.
        assertThrows(IOException::class.java) {
            BackupZip.writeVia(temp, { picked.outputStream() }) { out ->
                out.write(m)
                throw IOException("disk full")
            }
        }
        assertArrayEquals(byteArrayOf(9, 9, 9), picked.readBytes())
        // Something that isn't a whole backup isn't copied either.
        assertThrows(IOException::class.java) {
            BackupZip.writeVia(temp, { picked.outputStream() }) { out -> out.write(m); BackupZip.Written(m.size.toLong(), 0, 0) }
        }
        assertArrayEquals(byteArrayOf(9, 9, 9), picked.readBytes())
        assertFalse(temp.exists())
        // A complete one goes in, and reads back.
        val written = BackupZip.writeVia(temp, { picked.outputStream() }) { BackupZip.write(it, manifest, records, 1_797_332_400_000L) }
        assertEquals(picked.length(), written.bytes)
        assertFalse(temp.exists())
        assertEquals(0, BackupZip.read(picked, File(dir, "out-m"), File(dir, "out-r")))
        assertArrayEquals(r, File(dir, "out-r").readBytes())
    }

    // @feature:backup.include-attachments
    @Test
    fun attachmentsGoInAfterTheRecordsAndComeBackOut() {
        manifest.writeBytes(m)
        records.writeBytes(r)
        val a = BackupZip.FileEntry(U1, U2, U3)
        val b = BackupZip.FileEntry(U1, U3, U2)
        val fa = File(dir, "a.kept").apply { writeBytes(byteArrayOf(1, 2, 3)) }
        val out = ByteArrayOutputStream()
        // b's file is gone by the time it's zipped: left out, counted.
        val written = BackupZip.write(out, manifest, records, 1_797_332_400_000L, listOf(a to fa, b to File(dir, "gone.kept")))
        assertEquals(BackupZip.Written(out.size().toLong(), files = 1, missing = 1), written)
        BackupZip.copyIn(ByteArrayInputStream(out.toByteArray()), zip)
        read()
        assertEquals(listOf(a), BackupZip.files(zip))
        val to = File(dir, "x.sealed")
        BackupZip.extractFile(zip, a, to)
        assertArrayEquals(byteArrayOf(1, 2, 3), to.readBytes())
        assertThrows(BackupZip.NotABackup::class.java) { BackupZip.extractFile(zip, b, to) }
    }

    // @feature:backup.auto-folder
    @Test
    fun aBackupToldToStopStopsBetweenPieces() {
        manifest.writeBytes(m)
        records.writeBytes(ByteArray(300_000))
        val fa = File(dir, "a.kept").apply { writeBytes(byteArrayOf(1, 2, 3)) }
        var asked = 0
        val out = ByteArrayOutputStream()
        // Stopped in the middle of the records: no more is written.
        assertThrows(BackupZip.Stopped::class.java) {
            BackupZip.write(out, manifest, records, 1_797_332_400_000L, listOf(BackupZip.FileEntry(U1, U2, U3) to fa), stopped = { ++asked > 3 })
        }
        assertEquals(4, asked)
        assertTrue("${out.size()}", out.size() < 300_000)
    }

    // @feature:backup.include-attachments
    @Test
    fun anAttachmentWhoseBytesDontMatchItsCrcIsRefused() {
        val good = BackupZip.FileEntry(U1, U2, U3)
        val bad = BackupZip.FileEntry(U1, U3, U2)
        zip.writeBytes(
            Zip().add("backup.json", m).add("records.msgpack", r)
                .add(good.name, byteArrayOf(1, 2, 3))
                .add(bad.name, byteArrayOf(4, 5, 6), badCrc = true)
                .bytes(),
        )
        read()
        val to = File(dir, "x.sealed")
        BackupZip.extractFile(zip, good, to)
        assertArrayEquals(byteArrayOf(1, 2, 3), to.readBytes())
        // Damaged or altered: not taken (the restore skips and counts it).
        assertThrows(BackupZip.NotABackup::class.java) { BackupZip.extractFile(zip, bad, to) }
    }

    // @feature:backup.include-attachments
    @Test
    fun onlyFilesWithThreeIdsAreAttachments() {
        zip.writeBytes(
            Zip().add("backup.json", m).add("records.msgpack", r)
                .add("files/$U1/$U2/$U3", byteArrayOf(1))
                .add("files/$U1/$U2", byteArrayOf(2))
                .add("files/$U1/$U2/$U3/x", byteArrayOf(3))
                .add("files/$U1/$U2/NOT-AN-ID", byteArrayOf(4))
                .add("files/00000000-0000-4000-8000-00000000000A/$U2/$U3", byteArrayOf(5))
                .add("notes.txt", byteArrayOf(6))
                .bytes(),
        )
        read()
        assertEquals(listOf(BackupZip.FileEntry(U1, U2, U3)), BackupZip.files(zip))
        assertEquals(null, BackupZip.fileEntry("files/../$U2/$U3"))
    }

    @Test
    fun notAZipIsRefused() {
        refused(ByteArray(0))
        refused("not a zip at all, just some words that go on for a while".toByteArray())
    }

    @Test
    fun theEntriesInAnotherOrderAreRefused() {
        refused(Zip().add("records.msgpack", r).add("backup.json", m).bytes())
        refused(Zip().add("backup.json", m).bytes())
        refused(Zip().add("other.txt", m).add("backup.json", m).add("records.msgpack", r).bytes())
    }

    @Test
    fun aCompressedEntryIsRefused() {
        val out = ByteArrayOutputStream()
        ZipOutputStream(out).use { z ->
            z.putNextEntry(ZipEntry("backup.json"))
            z.write(m)
            z.closeEntry()
            z.putNextEntry(ZipEntry("records.msgpack"))
            z.write(r)
            z.closeEntry()
        }
        refused(out.toByteArray())
        // An attachment compressed after the head: refused all the same, as the web's.
        refused(Zip().add("backup.json", m).add("records.msgpack", r).add("files/s/i/a", r, method = 8).bytes())
    }

    @Test
    fun anEntryOverItsCapIsRefused() {
        refused(Zip().add("backup.json", ByteArray((BackupZip.MAX_MANIFEST_BYTES + 1).toInt())).add("records.msgpack", r).bytes())
        // Its directory claiming less than its data, or more: read as claimed, then refused.
        refused(Zip().add("backup.json", m, claim = BackupZip.MAX_MANIFEST_BYTES + 1).add("records.msgpack", r).bytes())
        refused(Zip().add("backup.json", m).add("records.msgpack", r, claim = 3_000_000_000L).bytes())
    }

    @Test
    fun dataAfterOrBeforeTheZipIsRefused() {
        val good = Zip().add("backup.json", m).add("records.msgpack", r).bytes()
        zip.writeBytes(good)
        read()
        refused(good + byteArrayOf(0))
        refused(good + ByteArray(100))
        refused(byteArrayOf(1, 2, 3) + good)
        // A comment at the end.
        refused(Zip().add("backup.json", m).add("records.msgpack", r).bytes(comment = "hi".toByteArray()))
    }

    /** A zip written by hand, so tests can make what a zip library wouldn't. */
    private class Zip {
        private val body = ByteArrayOutputStream()
        private val dir = ByteArrayOutputStream()
        private var count = 0

        fun add(name: String, data: ByteArray, method: Int = 0, descriptor: Boolean = false, claim: Long? = null, badCrc: Boolean = false): Zip {
            val crc = CRC32().apply { update(data) }.value xor (if (badCrc) 1L else 0L)
            val at = body.size()
            val n = name.toByteArray()
            val flag = if (descriptor) 8 else 0
            val size = claim ?: data.size.toLong()
            body.write(le(4, 0x04034b50L) + le(2, 20) + le(2, flag.toLong()) + le(2, method.toLong()) + le(4, 0) +
                le(4, if (descriptor) 0 else crc) + le(4, if (descriptor) 0 else size) + le(4, if (descriptor) 0 else size) +
                le(2, n.size.toLong()) + le(2, 0) + n)
            body.write(data)
            if (descriptor) body.write(le(4, 0x08074b50L) + le(4, crc) + le(4, size) + le(4, size))
            dir.write(le(4, 0x02014b50L) + le(2, 20) + le(2, 20) + le(2, flag.toLong()) + le(2, method.toLong()) + le(4, 0) +
                le(4, crc) + le(4, size) + le(4, size) + le(2, n.size.toLong()) + le(2, 0) + le(2, 0) + le(2, 0) + le(2, 0) +
                le(4, 0) + le(4, at.toLong()) + n)
            count++
            return this
        }

        fun bytes(comment: ByteArray = ByteArray(0)): ByteArray {
            val d = dir.toByteArray()
            val end = le(4, 0x06054b50L) + le(2, 0) + le(2, 0) + le(2, count.toLong()) + le(2, count.toLong()) +
                le(4, d.size.toLong()) + le(4, body.size().toLong()) + le(2, comment.size.toLong()) + comment
            return body.toByteArray() + d + end
        }

        private fun le(n: Int, v: Long): ByteArray {
            val b = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN).putLong(v).array()
            return b.copyOf(n)
        }
    }
}
