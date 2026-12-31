package com.ensydo.nativeapp.screens.settings

import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.core.SyncNote
import com.ensydo.nativeapp.core.syncNote
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.ui.EnsydoTheme
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.nio.channels.FileChannel
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.robolectric.annotation.Config

/** Settings › Import › Google Keep over a fake core's answers: what's found and what stays out, bringing it in, and its pictures after it. */
// @feature:import.google-keep
@Config(qualifiers = "w412dp-h2400dp")
class KeepImportComposeTest : NotesComposeTest() {
    private class Fake(val answer: String?) : ScreenSource {
        val sent = CopyOnWriteArrayList<JSONObject>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable = AutoCloseable {}
        override fun read(key: String): String? = null
        override fun send(event: () -> JSONObject) {
            sent.add(event())
        }

        override fun importKeep(input: String): String? = answer
    }

    private val words = KeepWords("Google Keep", "Google Keep archive", "Picture")
    private val opened = CopyOnWriteArrayList<FileChannel>()
    private val lists = CopyOnWriteArrayList<String>()

    /** Whether a file is a note is the core's to say. */
    @Before
    fun needsTheCore() = assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)

    private fun node(tag: String) = rule.onAllNodes(hasTestTag(tag) and inSight, useUnmergedTree = true)[0]

    private fun shown(tag: String) = count(tag) > 0

    private fun said(text: String) = rule.onAllNodes(hasText(text) and inSight, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    /** An empty zip (its end record alone), which stays open until the import lets go of it. */
    private fun picked(name: String = "takeout.zip") = PickedPlaces(name) {
        val file = File.createTempFile("keep", ".zip").apply { writeBytes(byteArrayOf(0x50, 0x4b, 5, 6) + ByteArray(18)) }
        FileInputStream(file).channel.also { opened += it }
    }

    private fun open(fake: Fake, run: ImportRun = ImportRun()): ImportViewModel {
        val vm = ImportViewModel(fake, run)
        rule.setContent { EnsydoTheme { ImportSettings(vm) { lists += it } } }
        await { shown("import-sources") }
        node("import-source-keep").performClick()
        await { shown("import-keep-file") }
        return vm
    }

    @Test
    fun theNotesFoundAreBroughtInAndThenTheirPictures() {
        val fake = Fake(FOUND)
        val vm = open(fake)
        vm.keep.open(words) { listOf(picked()) }
        await { shown("import-keep-preview") }
        assertTrue(said("5 notes found") && said("Archived, into a list of their own"))
        assertFalse("nothing to count, no row", said("Recordings and other files"))
        // What stays out, by name, and that there are more.
        assertTrue(said("In Keep's trash") && said("Old, Older, …"))
        assertTrue(said("Colours of notes"))
        node("import-keep-start").performClick()
        await { fake.sent.isNotEmpty() }
        val e = fake.sent.single()
        assertEquals("import" to "keep", e.getString("feature") to e.getString("event"))
        assertEquals("Google Keep archive", e.getJSONObject("input").getJSONObject("words").getString("archive"))
        await { shown("import-keep-progress") && !shown("import-keep-preview") }
        node("import-keep-file").assertIsNotEnabled()
        node("import-keep-progress-count").assertTextEquals("0 of 5 notes")
        assertTrue("what stays out is still there", shown("import-keep-left"))
        // The notes are here: their pictures follow, one of which can't be read.
        val came = syncNote(JSONObject("""{"op":"done","error":null,"call":{"call":"keep","lists":2,"list":"l1","notes":4,"already":1,"attach":[$PICTURE,$PICTURE]}}""")) as SyncNote.KeepCame
        assertNull(came.error)
        runBlocking {
            vm.run.keepMade(came.made, came.error) { from, files, tell ->
                assertEquals(listOf("n1", "n1"), files.map { it.item })
                assertTrue("the zip is open while they're read", opened.single().isOpen)
                assertTrue(runCatching { from.open(files[0].entry) }.exceptionOrNull() is IOException)
                tell(1)
                assertEquals(ImportRunning(ImportRun.KEEP, 1, 2, ImportUnit.Files), vm.run.running.value)
                1
            }
        }
        assertFalse(opened.single().isOpen)
        await { shown("import-keep-done") }
        node("import-keep-done").assertTextEquals(
            "Brought in: 4 notes. 1 was here already, or is in the trash. 1 picture or file follows in the background. " +
                "1 picture or file didn't come in: it can't be read, or there's no room for it. Import the file again to try once more.",
        )
        assertFalse(shown("import-keep-progress"))
        node("import-keep-open").performClick()
        assertEquals(listOf("l1"), lists)
    }

    @Test
    fun anImportThatStopsSaysWhyAndTakesNoPictures() {
        val fake = Fake(FOUND)
        val vm = open(fake)
        vm.keep.open(words) { listOf(picked()) }
        await { shown("import-keep-start") }
        node("import-keep-start").performClick()
        await { vm.run.running.value != null }
        val came = syncNote(JSONObject("""{"op":"done","error":"disk full","call":{"call":"keep","lists":1,"notes":2,"already":0,"attach":[$PICTURE]}}""")) as SyncNote.KeepCame
        runBlocking { vm.run.keepMade(came.made, came.error) { _, _, _ -> error("no pictures") } }
        await { shown("import-keep-error") }
        assertFalse(shown("import-keep-open"))
        assertFalse(opened.single().isOpen)
        assertNull(vm.run.running.value)
    }

    @Test
    fun anImportCutOffIsSaidUntilOneGoesThrough() {
        val folder = File.createTempFile("taken", "").apply { delete() }
        val file = File(folder, ".importing")
        val scope = CoroutineScope(SupervisorJob())
        val cutOff = "The last import didn't finish. Choose the same file again to bring in the rest. What's here already isn't added again."
        // It began, and the app was ended.
        ImportRun(KeepOpen(scope) { file }).startKeep(3, KeepTakeout.read(listOf(picked())))
        await { file.isFile }
        val fake = Fake(FOUND)
        val vm = open(fake, ImportRun(KeepOpen(scope) { file }))
        await { shown("import-keep") && said(cutOff) }
        vm.keep.open(words) { listOf(picked()) }
        await { shown("import-keep-start") }
        assertFalse("a file is picked", said(cutOff))
        node("import-keep-start").performClick()
        await { vm.run.running.value != null }
        runBlocking {
            vm.run.lookForCutOff()
            assertFalse("this one runs", vm.run.cutOff.value)
            vm.run.keepMade(KeepMade(notes = 2, already = 3), null) { _, _, _ -> 0 }
        }
        await { !file.exists() }
        await { shown("import-keep-done") }
        assertFalse(said(cutOff))
        folder.deleteRecursively()
    }

    @Test
    fun aFileWithoutNotesSaysSoAndIsLetGo() {
        val vm = open(Fake(null))
        vm.keep.open(words) { listOf(picked("photos.zip")) }
        await { shown("import-keep-error") }
        assertTrue(said("photos.zip has no notes from Google Keep in it (the zip from takeout.google.com with Keep selected)."))
        assertFalse(shown("import-keep-preview"))
        await { !opened.single().isOpen }
    }

    @Test
    fun aNewPickAndTheEndOfThePageLetGoOfTheZip() {
        val vm = open(Fake(FOUND))
        vm.keep.open(words) { listOf(picked()) }
        await { shown("import-keep-start") }
        vm.keep.open(words) { listOf(picked()) }
        await { opened.size == 2 && shown("import-keep-start") }
        assertEquals(listOf(false, true), opened.map { it.isOpen })
        vm.keep.close()
        assertFalse(opened[1].isOpen)
    }

    companion object {
        const val PICTURE = """{"item":"n1","list":"l1","entry":"Keep/a.png","name":"a.png","kind":"image/png","addedAt":"2020-01-01T00:00:00.000Z"}"""
        const val FOUND = """{"notes":3,"checklists":2,"archived":1,"labels":2,"pictures":2,"files":0,
            "left":[{"why":"trashed","count":3,"names":["Old","Older"]},{"why":"colours","count":2,"names":[]}]}"""
    }
}
