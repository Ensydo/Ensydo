package com.ensydo.nativeapp.core

import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.time.ZoneOffset
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The photos and scans the app makes itself to attach: each in a folder of its own, only these deleted. */
// @feature:attachments.camera-scan
class TakenFilesTest {
    private val root = Files.createTempDirectory("transfers").toFile()
    private val dir = File(root, "taken")
    private val taken = TakenFiles(dir)

    @Test
    fun namesSayWhatAndWhenToTheMinute() {
        val at = 1_793_282_700_000L // 2026-10-29 14:05 UTC
        assertEquals("Photo 2026-10-29 14.05.jpg", TakenFiles.photoName(at, ZoneOffset.UTC))
        assertEquals("Scan 2026-10-29 14.05.pdf", TakenFiles.scanName(at, ZoneOffset.UTC))
        assertEquals("Scan 2026-10-29 15.05.pdf", TakenFiles.scanName(at, ZoneOffset.ofHours(1)))
    }

    @Test
    fun twoTakenInTheSameMinuteKeepTheirName() {
        val a = taken.create("Scan 2026-10-29 14.05.pdf")!!
        val b = taken.create("Scan 2026-10-29 14.05.pdf")!!
        assertEquals(a.name, b.name)
        assertNotEquals(a, b)
        assertTrue(a.isFile && b.isFile)
        assertEquals(dir.canonicalFile, a.parentFile!!.parentFile!!.canonicalFile)
        assertNull(taken.create("../x.jpg"))
    }

    @Test
    fun copiesTheScannersDocumentOrNothing() {
        val copied = taken.copy("Scan.pdf") { "%PDF".byteInputStream() }!!
        assertEquals("%PDF", copied.readText())
        assertNull(taken.copy("Gone.pdf") { null })
        assertNull(taken.copy("Broken.pdf") { throw IOException("gone") })
        // Only the one copied is left.
        assertEquals(1, dir.listFiles()!!.size)
    }

    @Test
    fun discardsOnlyItsOwnFiles() {
        val photo = taken.create("Photo.jpg")!!
        val outside = File(root, "Other.jpg").apply { writeText("x") }
        val nested = File(root, "a/b.jpg").apply { parentFile!!.mkdirs(); writeText("x") }
        assertNull(taken.own(outside.path))
        assertNull(taken.own(nested.path))
        assertNull(taken.own(File(dir, "loose.jpg").path))
        taken.discard(outside)
        taken.discard(nested)
        assertTrue(outside.exists() && nested.exists())
        assertEquals(photo, taken.own(photo.path))
        taken.discard(photo)
        assertFalse(photo.exists())
        assertFalse(photo.parentFile!!.exists())
    }

    @Test
    fun sweepsOnlyWhatsOld() {
        val old = taken.create("Old.jpg")!!
        old.parentFile!!.setLastModified(1_000)
        val fresh = taken.create("Fresh.jpg")!!
        assertEquals(1, taken.sweep(olderThan = System.currentTimeMillis() - 60_000))
        assertFalse(old.exists())
        assertTrue(fresh.exists())
    }

    @Test
    fun aTakenFilesAttachEndRunsItsCleanupOnce() {
        val hub = FilesHub()
        var ran = 0
        hub.whenEnded("t1", { ran++ })
        hub.note(FilesNote.Done("attach", "task", "t2", null, "attached", null, null, null, null, null))
        assertEquals(0, ran)
        hub.note(FilesNote.Done("attach", "task", "t1", "a1", "attached", null, null, null, null, null))
        hub.note(FilesNote.Done("attach", "task", "t1", "a1", "attached", null, null, null, null, null))
        assertEquals(1, ran)
        // One no core took: at once.
        hub.whenEnded("t3", { ran++ })
        hub.dropped("t3")
        assertEquals(2, ran)
    }
}
