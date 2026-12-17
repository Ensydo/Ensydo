package com.ensydo.nativeapp

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.OutputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Saving a list's export to the file the picker made ([saveExportFile]). */
@RunWith(RobolectricTestRunner::class)
class ExportFileTest {
    // The core's text as it is, BOM and CRLF included, in UTF-8; the file stays.
    // @feature:lists.export
    @Test
    fun theTextIsWrittenAsItIs() {
        val out = ByteArrayOutputStream()
        var deleted = 0
        val text = "\uFEFFID,Title\r\nt1,Grüße\r\n"
        assertTrue(saveExportFile(text, open = { out }, delete = { deleted++ }))
        assertArrayEquals(text.toByteArray(Charsets.UTF_8), out.toByteArray())
        assertEquals(0, deleted)
    }

    // The process died while the picker was up: the text is gone, so the empty file the picker made is deleted and it failed.
    // @feature:lists.export
    @Test
    fun noTextLeftDeletesTheEmptyFile() {
        var opened = 0
        var deleted = 0
        assertFalse(saveExportFile(null, open = { opened++; ByteArrayOutputStream() }, delete = { deleted++ }))
        assertEquals(0, opened)
        assertEquals(1, deleted)
    }

    // A write that failed deletes the partial file; a delete that fails too is ignored.
    // @feature:lists.export
    @Test
    fun aFailedWriteDeletesThePartialFile() {
        val broken = object : OutputStream() {
            override fun write(b: Int) = throw IOException("full")
            override fun write(b: ByteArray, off: Int, len: Int) = throw IOException("full")
        }
        var deleted = 0
        assertFalse(saveExportFile("x", open = { broken }, delete = { deleted++; throw IOException("gone") }))
        assertEquals(1, deleted)
        assertFalse(saveExportFile("x", open = { null }, delete = {}))
    }
}
