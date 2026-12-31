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

    // @feature:import.google-keep
    @Test
    fun halfACopyIsNeverTheFile() {
        var during: File? = null
        val copied = taken.copy("Picture.png", item = "t1", imported = TakenFiles.Imported("2020-09-13T12:26:40.123Z", "image/png")) {
            object : java.io.InputStream() {
                private var left = 3
                override fun read(): Int {
                    if (left == 0) return -1
                    // As a start would find it if the app ended here.
                    during = File(dir.listFiles()!!.single(), "Picture.png")
                    assertEquals(0, during!!.length())
                    return left--
                }
            }
        }!!
        assertEquals(during, copied)
        assertEquals(listOf<Byte>(3, 2, 1), copied.readBytes().toList())
        assertEquals("2020-09-13T12:26:40.123Z", taken.imported(copied)!!.addedAt)
    }

    @Test
    fun rewritesAFileWholeOrLeavesItAsItWas() {
        val drawing = taken.create("Plan.excalidraw")!!
        assertTrue(taken.rewrite(drawing, "one"))
        assertTrue(taken.rewrite(drawing, "two"))
        assertEquals("two", drawing.readText())
        assertEquals(listOf(drawing.name), drawing.parentFile!!.list()!!.toList())
        // One that isn't its own, or whose folder is gone.
        val outside = File(root, "Other.excalidraw").apply { writeText("x") }
        assertFalse(taken.rewrite(outside, "y"))
        assertEquals("x", outside.readText())
        taken.discard(drawing)
        assertFalse(taken.rewrite(drawing, "three"))
        assertFalse(drawing.exists())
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

    // A photo whose upload never succeeded is the only copy: the start's sweep leaves it, however old.
    @Test
    fun theSweepSparesAPhotoWhoseUploadNeverSucceeded() {
        val unfinished = taken.create("Unfinished.jpg", "task-1")!!.apply { writeText("jpeg") }
        val empty = taken.create("Empty.jpg", "task-1")!!
        val stray = taken.create("Stray.jpg")!!
        listOf(unfinished, empty, stray).forEach { it.parentFile!!.setLastModified(1_000) }
        assertEquals(2, taken.sweep(olderThan = System.currentTimeMillis()))
        assertTrue(unfinished.exists())
        assertFalse(empty.exists() || stray.exists())
        // And it's offered again, for its task.
        assertEquals(listOf(unfinished to "task-1"), taken.leftovers())
        assertEquals(emptyList<Pair<File, String>>(), taken.leftovers(except = unfinished.path))
        // Once it's uploaded, it goes with its folder.
        taken.discard(unfinished)
        assertFalse(unfinished.parentFile!!.exists())
        assertEquals(emptyList<File>(), dir.listFiles()!!.toList())
    }

    // What the camera was started for outlives the process: a new TakenFiles over the same folder reads it, once.
    @Test
    fun aCaptureUnderWayIsKeptOnDisk() {
        val photo = taken.create("Photo.jpg", "task-7")!!
        taken.expect(TakenFiles.Pending(TakenFiles.Pending.Kind.Photo, "task-7", photo.path))
        val again = TakenFiles(dir)
        assertEquals("task-7", again.itemOf(photo))
        assertNull(again.taken(TakenFiles.Pending.Kind.Scan))
        assertEquals(TakenFiles.Pending(TakenFiles.Pending.Kind.Photo, "task-7", photo.path), again.taken(TakenFiles.Pending.Kind.Photo))
        assertNull(again.taken(TakenFiles.Pending.Kind.Photo))
        // The record isn't a taken file, and no sweep takes it.
        taken.expect(TakenFiles.Pending(TakenFiles.Pending.Kind.Files, "task-8"))
        taken.sweep(olderThan = Long.MAX_VALUE)
        assertEquals(TakenFiles.Pending(TakenFiles.Pending.Kind.Files, "task-8"), TakenFiles(dir).pending())
    }

    @Test
    fun aTakenFilesAttachEndRunsItsCleanupOnce() {
        val hub = FilesHub()
        var ran = 0
        val attached = mutableListOf<Boolean>()
        hub.whenEnded("t1", { ran++; attached += (it != null) })
        hub.note(FilesNote.Done("attach", "task", "t2", null, "attached", null, null, null, null, null))
        assertEquals(0, ran)
        hub.note(FilesNote.Done("attach", "task", "t1", "a1", "attached", null, null, null, null, null))
        hub.note(FilesNote.Done("attach", "task", "t1", "a1", "attached", null, null, null, null, null))
        assertEquals(1, ran)
        // One no core took: at once, not attached.
        hub.whenEnded("t3", { ran++; attached += (it != null) })
        hub.dropped("t3")
        assertEquals(2, ran)
        // One that failed: not attached.
        hub.whenEnded("t4", { ran++; attached += (it != null) })
        hub.note(FilesNote.Done("attach", "task", "t4", null, "failed", "unreachable", null, null, null, null))
        assertEquals(listOf(true, false, false), attached)
    }

    // @feature:capture.share-target
    @Test
    fun aKeptSharesFileMovesHereUnderItsOwnName() {
        val from = File(root, "0").apply { writeText("pdf") }
        val file = taken.adopt(from, "scan.pdf", "t1")!!
        assertEquals(listOf("scan.pdf", "pdf"), listOf(file.name, file.readText()))
        assertFalse(from.exists())
        assertEquals(listOf(file to "t1"), taken.leftovers())
        assertNull("gone meanwhile", taken.adopt(from, "scan.pdf", "t1"))
        assertEquals(1, taken.leftovers().size)
    }
}
