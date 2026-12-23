package com.ensydo.nativeapp.screens.settings

import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** A Google Takeout zip is unpacked into its JSON files (google-tasks.ts `readGoogleTasks`); other files go as they are. */
@RunWith(RobolectricTestRunner::class)
class FileImportFilesTest {
    private fun zip(vararg entries: Pair<String, String>): ByteArray {
        val out = ByteArrayOutputStream()
        ZipOutputStream(out).use { z ->
            entries.forEach { (name, text) ->
                z.putNextEntry(ZipEntry(name))
                z.write(text.toByteArray())
                z.closeEntry()
            }
        }
        return out.toByteArray()
    }

    private fun picked(name: String, bytes: ByteArray) = PickedFile(name) { bytes.inputStream() }

    // @feature:import.google-tasks
    @Test
    fun aTakeoutZipGivesEachOfItsJsonFiles() {
        val takeout = zip(
            "Takeout/archive_browser.html" to "<html>",
            "Takeout/Tasks/Tasks.json" to """{"kind":"tasks#taskLists","items":[]}""",
            "Takeout/Aufgaben/Other.JSON" to "{}",
        )
        val texts = FileImportFiles.texts(FileImporter.GOOGLE, listOf(picked("takeout.zip", takeout)))
        assertEquals(
            listOf(
                FileText("takeout.zip/Takeout/Tasks/Tasks.json", """{"kind":"tasks#taskLists","items":[]}"""),
                FileText("takeout.zip/Takeout/Aufgaben/Other.JSON", "{}"),
            ),
            texts,
        )
    }

    // @feature:import.google-tasks
    @Test
    fun anEntryOverTheLimitIsLeftOut() {
        val takeout = zip("big.json" to "x".repeat(200), "Tasks.json" to "{}")
        assertEquals(listOf(FileText("t.zip/Tasks.json", "{}")), FileImportFiles.unzipJson(takeout.inputStream(), "t.zip", max = 100))
    }

    // @feature:import.google-tasks
    @Test
    fun entriesPastTheZipsTotalAreLeftOut() {
        val takeout = zip("a.json" to "a".repeat(60), "b.json" to "b".repeat(60), "c.json" to "c".repeat(40))
        assertEquals(
            listOf("t.zip/a.json", "t.zip/c.json"),
            FileImportFiles.unzipJson(takeout.inputStream(), "t.zip", max = 100, maxTotal = 100).map { it.name },
        )
    }

    // @feature:import.ticktick
    @Test
    fun aFileOverTheLimitIsNotReadThroughAndIsEmpty() {
        var taken = 0
        val endless = PickedFile("big.csv") {
            object : java.io.InputStream() {
                override fun read(): Int = 'x'.code.also { taken++ }

                override fun read(b: ByteArray, off: Int, len: Int): Int = len.also { taken += len }
            }
        }
        assertEquals(listOf(FileText("big.csv", "")), FileImportFiles.texts(FileImporter.TICKTICK, listOf(endless), max = 100_000))
        assertTrue(taken < 500_000)
        val fits = picked("ok.csv", "x".repeat(100).toByteArray())
        assertEquals("x".repeat(100), FileImportFiles.texts(FileImporter.TICKTICK, listOf(fits), max = 100).single().text)
    }

    // @feature:import.google-tasks
    @Test
    fun aTasksJsonOrAZipWithoutOneGoesAsItIs() {
        assertEquals(listOf(FileText("Tasks.json", "{}")), FileImportFiles.texts(FileImporter.GOOGLE, listOf(picked("Tasks.json", "{}".toByteArray()))))
        // No JSON in it: a file the core says isn't one.
        assertEquals(listOf(FileText("x.zip", "")), FileImportFiles.texts(FileImporter.GOOGLE, listOf(picked("x.zip", zip("a.txt" to "hi")))))
    }

    // @feature:import.ticktick
    @Test
    fun aZipIsOnlyUnpackedForGoogleAndAFileThatWontOpenIsEmpty() {
        val bytes = zip("a.json" to "{}")
        assertEquals(1, FileImportFiles.texts(FileImporter.TICKTICK, listOf(picked("a.csv", bytes))).size)
        assertEquals("a.csv", FileImportFiles.texts(FileImporter.TICKTICK, listOf(picked("a.csv", bytes))).single().name)
        val gone = PickedFile("gone.csv") { throw java.io.IOException("gone") }
        assertEquals(listOf(FileText("gone.csv", "")), FileImportFiles.texts(FileImporter.TICKTICK, listOf(gone)))
    }
}
