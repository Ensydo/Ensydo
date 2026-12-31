package com.ensydo.nativeapp.screens.settings

import com.ensydo.nativeapp.screens.RealCore
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.nio.file.Files
import java.util.zip.CRC32
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Google Takeouts, made up here, read by the app and the real core (the Rust library on the JVM: `-PrustLib`, skipped without it). */
// @feature:import.google-keep
@RunWith(RobolectricTestRunner::class)
class KeepTakeoutRealCoreTest {
    private val dir = Files.createTempDirectory("keep").toFile()
    private val words = KeepWords("Google Keep", "Google Keep archive", "Picture")

    @Before
    fun needsTheCore() = assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)

    private fun note(title: String, more: String = "") =
        """{"title":"$title","textContent":"Text","isTrashed":false,"isArchived":false,"isPinned":false,"color":"DEFAULT","createdTimestampUsec":1600000000000000,"userEditedTimestampUsec":1600000000000000$more}"""

    private fun zip(files: Map<String, ByteArray>, stored: Set<String> = emptySet()): ByteArray = ByteArrayOutputStream().also { out ->
        ZipOutputStream(out).use { z ->
            files.forEach { (name, bytes) ->
                val entry = ZipEntry(name)
                if (name in stored) entry.apply { method = ZipEntry.STORED; size = bytes.size.toLong(); crc = CRC32().apply { update(bytes) }.value }
                z.putNextEntry(entry)
                z.write(bytes)
                z.closeEntry()
            }
        }
    }.toByteArray()

    private fun picked(name: String, bytes: ByteArray) = PickedPlaces(name) { FileInputStream(File.createTempFile("picked", null, dir).apply { writeBytes(bytes) }).channel }

    private fun names(t: KeepTakeout, key: String) = t.input(words).getJSONArray(key).let { a -> List(a.length()) { a.getJSONObject(it).getString("name") } }

    private fun found(t: KeepTakeout): KeepFound? = RealCore(emptyMap()).use { core ->
        core.start()
        core.importKeep(t.input(words).toString())?.let { KeepFound.parse(JSONObject(it)) }
    }

    @Test
    fun aSplitTakeoutIsReadWithItsPictures() {
        val picture = ByteArray(200_000) { (it * 31 % 251).toByte() }
        val first = zip(
            mapOf(
                "Takeout/Notizen/Meer.json" to note("Meer", ""","attachments":[{"filePath":"a.png","mimetype":"image/png"}]""").toByteArray(),
                "Takeout/Notizen/Meer.html" to "<html>".toByteArray(),
                "Takeout/Notizen/a.png" to picture,
                "Takeout/archive_browser.json" to "{}".toByteArray(),
            ),
        )
        val second = zip(mapOf("Takeout/Notizen/Einkauf.json" to note("Einkauf", ""","listContent":[{"text":"Milch","isChecked":true}]""").toByteArray(), "b.jpg" to picture), stored = setOf("b.jpg"))
        KeepTakeout.read(listOf(picked("1.zip", first), picked("2.zip", second), picked("Allein.json", note("Allein").toByteArray()))).use { t ->
            assertEquals(listOf("Takeout/Notizen/Meer.json", "Takeout/Notizen/Einkauf.json", "Allein.json"), names(t, "files"))
            assertTrue("Takeout/Notizen/a.png" in names(t, "entries"))
            assertEquals(emptyList<String>(), t.unread)
            assertArrayEquals("packed", picture, t.open("Takeout/Notizen/a.png").use { it.readBytes() })
            assertArrayEquals("stored", picture, t.open("b.jpg").use { it.readBytes() })
            assertThrows(IOException::class.java) { t.open("../../etc/passwd") }
            val f = found(t)!!
            assertEquals(3, f.count)
            assertEquals(1, f.checklists)
            assertEquals(1, f.pictures)
        }
    }

    @Test
    fun filesThatArentATakeoutAreNamedAndTheRestComesIn() {
        val whole = zip(mapOf("Keep/A.json" to note("A").toByteArray()))
        val files = listOf(
            picked("text.zip", "nope".toByteArray()),
            picked("cut.zip", whole.copyOf(whole.size - 30)),
            picked("other.json", "{}".toByteArray()),
            picked("empty.json", ByteArray(0)),
            PickedPlaces("gone.zip") { throw IOException("gone") },
        )
        KeepTakeout.read(files + picked("good.zip", whole)).use { t ->
            assertEquals(listOf("text.zip", "cut.zip", "other.json", "empty.json", "gone.zip"), t.unread)
            assertEquals(1, found(t)!!.count)
        }
        KeepTakeout.read(files).use { assertNull(found(it)) }
    }

    @Test
    fun aFileThatHoldsMoreThanItSaysIsntUnpackedPastThat() {
        val big = ByteArray(300_000)
        val bytes = zip(mapOf("Keep/A.json" to note("A").toByteArray(), "Keep/bomb.png" to big))
        // The list of contents says 10 bytes: its size is 24 bytes into the entry, 22 before the name.
        val at = String(bytes, Charsets.ISO_8859_1).lastIndexOf("Keep/bomb.png") - 46 + 24
        byteArrayOf(10, 0, 0, 0).copyInto(bytes, at)
        KeepTakeout.read(listOf(picked("bomb.zip", bytes))).use { t ->
            val out = ByteArrayOutputStream()
            assertThrows(IOException::class.java) { t.open("Keep/bomb.png").use { it.copyTo(out) } }
            assertTrue("${out.size()} bytes came out", out.size() <= 10)
        }
    }

    @Test
    fun theNotesAreLookedForOnlySoFar() {
        val all = (1..5).associate { "Keep/$it.json" to note("N$it").toByteArray() }
        // (Stored, so its packed bytes are as many again.)
        val bytes = zip(all, stored = all.keys)
        val one = note("N1").length.toLong()
        KeepTakeout.read(listOf(picked("many.zip", bytes)), maxUnpacked = 6 * one).use { t -> assertEquals(3, names(t, "files").size) }
    }

    @Test
    fun filesTheirAppTakesBackAreNamedAndABrokenReadClosesTheRest() {
        val whole = zip(mapOf("Keep/A.json" to note("A").toByteArray()))
        val opened = mutableListOf<java.nio.channels.FileChannel>()
        fun good() = picked("good.zip", whole).let { p -> PickedPlaces(p.name) { p.open().also { opened += it } } }
        KeepTakeout.read(listOf(PickedPlaces("mine.zip") { throw SecurityException("no") }, good())).use { t ->
            assertEquals(listOf("mine.zip"), t.unread)
            assertEquals(1, names(t, "files").size)
        }
        assertThrows(IllegalStateException::class.java) { KeepTakeout.read(listOf(good(), PickedPlaces("odd.zip") { error("odd") })) }
        assertTrue(opened.size == 2 && opened.none { it.isOpen })
    }

    @Test
    fun aNoteThatCantBeUnpackedIsSaid() {
        val bytes = zip(mapOf("Keep/A.json" to note("A").toByteArray(), "Keep/B.json" to note("B").toByteArray()))
        // The list says that B is encrypted: its flags are 8 bytes into the entry.
        val at = String(bytes, Charsets.ISO_8859_1).lastIndexOf("Keep/B.json") - 46 + 8
        bytes[at] = 1
        KeepTakeout.read(listOf(picked("locked.zip", bytes))).use { t ->
            val f = found(t)!!
            assertEquals(1, f.count)
            assertEquals(listOf("broken" to 1), f.left.map { it.why to it.count })
        }
    }
}
