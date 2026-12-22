package com.ensydo.nativeapp.core

import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The opened attachments' plaintext files: only bare `.plain` names in the transfers' directory, discarded by the shell. */
// @feature:attachments.viewer
class OpenedFilesTest {
    private val root = Files.createTempDirectory("opened").toFile()
    private val dir = File(root, "transfers").apply { mkdirs() }
    private val opened = OpenedFiles(dir)

    @Test
    fun resolvesOnlyBarePlainNames() {
        assertEquals(File(dir, "t1-2.plain"), opened.file("t1-2.plain"))
        for (bad in listOf("", ".plain", "t1.sealed", "a1.kept", "../t1.plain", "sub/t1.plain", "..\\t1.plain", "content://x/t1.plain", "file:/t1.plain")) {
            assertNull(bad, opened.file(bad))
        }
    }

    @Test
    fun discardsAndSweepsOnlyOpenedFiles() {
        val a = File(dir, "t1.plain").apply { writeText("a") }
        val b = File(dir, "t2.plain").apply { writeText("b") }
        val sealed = File(dir, "t3.sealed").apply { writeText("c") }
        val outside = File(root, "t4.plain").apply { writeText("d") }

        opened.discard("../t4.plain")
        assertTrue(outside.exists())
        opened.discard("t1.plain")
        assertFalse(a.exists())
        opened.discard("t1.plain")

        // Opened since the start: it's on screen, only what was left before goes.
        val began = 1_000_000_000_000L
        b.setLastModified(began - 60_000)
        val shown = File(dir, "t5.plain").apply { writeText("e") }
        shown.setLastModified(began + 1_000)
        assertEquals(1, opened.sweep(began))
        assertFalse(b.exists())
        assertTrue(shown.exists())
        assertTrue(sealed.exists())
        assertTrue(outside.exists())
        assertEquals(0, OpenedFiles(File(root, "none")).sweep(began))
    }
}
