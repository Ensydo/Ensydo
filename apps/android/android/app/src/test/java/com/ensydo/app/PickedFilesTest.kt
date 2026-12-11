package com.ensydo.app

import java.io.ByteArrayInputStream
import java.io.File
import java.nio.file.Files
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class PickedFilesTest {

    private lateinit var dir: File
    private lateinit var picked: PickedFiles

    @Before
    fun setUp() {
        dir = File(Files.createTempDirectory("picked").toFile(), "picked")
        picked = PickedFiles(dir)
    }

    @After
    fun tearDown() {
        dir.parentFile!!.deleteRecursively()
    }

    private fun add(name: String, text: String, type: String? = "image/jpeg") =
        picked.add(name, type) { ByteArrayInputStream(text.toByteArray()) }

    @Test
    fun copiesTheFileUnderItsName() {
        val p = add("IMG_1.jpg", "photo")
        assertEquals("IMG_1.jpg", p.name)
        assertEquals("image/jpeg", p.type)
        assertEquals("photo", File(p.path).readText())
    }

    @Test
    fun twoFilesWithTheSameNameDontClash() {
        val a = add("scan.pdf", "a")
        val b = add("scan.pdf", "b")
        assertNotEquals(a.path, b.path)
        assertEquals("a", File(a.path).readText())
        assertEquals("b", File(b.path).readText())
    }

    @Test
    fun aMissingTypeIsOctetStream() {
        assertEquals("application/octet-stream", add("x", "x", null).type)
        assertEquals("application/octet-stream", add("y", "y", "").type)
    }

    @Test
    fun namesStayNames() {
        assertEquals("passwd", PickedFiles.safeName("../../etc/passwd"))
        assertEquals("file", PickedFiles.safeName(""))
        assertEquals("env", PickedFiles.safeName(".env"))
    }

    @Test
    fun doneDeletesOnlyPickedFiles() {
        val p = add("a.jpg", "a")
        val outside = File(dir.parentFile, "other.txt").apply { writeText("keep") }
        assertFalse(picked.done(outside.path))
        assertTrue(outside.exists())
        assertTrue(picked.done(p.path))
        assertFalse(File(p.path).exists())
        assertFalse(File(p.path).parentFile!!.exists())
    }

    @Test
    fun clearRemovesLeftovers() {
        add("a.jpg", "a")
        picked.clear()
        assertFalse(dir.exists())
        // Still usable afterwards.
        assertEquals("b", File(add("b.jpg", "b").path).readText())
    }
}
