package com.ensydo.nativeapp.screens.settings

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch

/**
 * Settings › Import from a file over a fake core: the files picked are read and previewed by the
 * core's `import_file` reader; the preview shows the lists by folder and the names that clash;
 * Keep · Omit · Archive and Add to mine change what the `file` event sends; the files that aren't
 * one say so in the web's words; nothing starts while another import runs.
 */
// A tall phone: the page's rows all on screen, as the Settings list scrolls them there.
@Config(qualifiers = "w412dp-h2400dp")
class FileImportComposeTest : NotesComposeTest() {
    /** The core: its `import_file` reader's answer, and what it was asked and sent. */
    private class Fake(val answer: String = FOUND) : ScreenSource {
        val sent = CopyOnWriteArrayList<JSONObject>()
        val read = CopyOnWriteArrayList<JSONObject>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable = AutoCloseable {}
        override fun read(key: String): String? = null
        override fun send(event: () -> JSONObject) {
            sent.add(event())
        }

        override fun importFile(input: String): String {
            read.add(JSONObject(input))
            return answer
        }
    }

    private fun tap(tag: String) = rule.onAllNodes(hasTestTag(tag) and inSight, useUnmergedTree = true)[0].performClick()

    private fun node(tag: String) = rule.onAllNodes(hasTestTag(tag) and inSight, useUnmergedTree = true)[0]

    private fun shown(tag: String) = rule.onAllNodes(hasTestTag(tag) and inSight, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    private fun said(text: String) = rule.onAllNodes(hasText(text) and inSight, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    private fun open(fake: Fake, source: String, run: ImportRun = ImportRun()): ImportViewModel {
        val vm = ImportViewModel(fake, run)
        rule.setContent { EnsydoTheme { ImportSettings(vm, onOpenList = {}) } }
        await { shown("import-sources") }
        tap("import-source-$source")
        await { shown("import-$source-file") }
        return vm
    }

    private fun file(name: String, text: String) = PickedFile(name) { text.byteInputStream() }

    // @feature:import.ticktick
    // @feature:import.merge-choice
    @Test
    fun aTickTickBackupIsPreviewedByFolderAndImportedAsChosen() {
        val fake = Fake()
        val vm = open(fake, FileImporter.TICKTICK)
        vm.files.open(FileImporter.TICKTICK) { listOf(file("backup.csv", "csv")) }
        await { shown("import-ticktick-preview") }
        // What the core was asked to read.
        val asked = fake.read.single()
        assertEquals("ticktick", asked.getString("source"))
        assertEquals("backup.csv", asked.getJSONArray("files").getJSONObject(0).getString("name"))
        assertEquals("csv", asked.getJSONArray("files").getJSONObject(0).getString("text"))
        // The lists by folder (Work's two, then those without one under "Lists"), and both clashes.
        assertTrue(said("Found 3 lists with 6 tasks."))
        assertTrue(said("Work") && said("Lists"))
        assertEquals(3, count("import-ticktick-list"))
        assertEquals(2, count("import-ticktick-clash"))
        // Omitting Errands leaves no list of its name kept: its clash goes.
        tap("import-ticktick-list-2-omit")
        await { count("import-ticktick-clash") == 1 }
        // Archive Plans, and add Work's lists to the area here.
        tap("import-ticktick-list-0-archive")
        tap("import-ticktick-clash-folder:work-merge")
        tap("import-ticktick-start")
        await { fake.sent.isNotEmpty() }
        val e = fake.sent.single()
        assertEquals("import", e.getString("feature"))
        assertEquals("file", e.getString("event"))
        assertEquals("ticktick", e.getString("source"))
        assertEquals("csv", e.getJSONArray("files").getJSONObject(0).getString("text"))
        assertEquals(listOf("archive", "archive", "omit"), List(3) { e.getJSONArray("choices").getString(it) })
        assertEquals(listOf("folder:work"), List(e.getJSONArray("merge").length()) { e.getJSONArray("merge").getString(it) })
        assertEquals("Personal", e.getString("personalName"))
        // The preview's gone; the core tells how far, then how it ended.
        await { !shown("import-ticktick-preview") }
        vm.run.progress(2, 6)
        await { shown("import-ticktick-progress") }
        vm.run.end(2, 6, null)
        await { shown("import-ticktick-done") && !shown("import-ticktick-progress") }
        rule.onAllNodes(hasTestTag("import-ticktick-done"), useUnmergedTree = true)[0].assertTextEquals("Imported: 2 new lists, 6 tasks.")
    }

    // @feature:import.merge-choice
    @Test
    fun aClashKeepsBothUntilAddToMineIsPicked() {
        val fake = Fake()
        val vm = open(fake, FileImporter.TICKTICK)
        vm.files.open(FileImporter.TICKTICK) { listOf(file("backup.csv", "csv")) }
        await { shown("import-ticktick-preview") }
        assertTrue(said("You already have lists with these names. Add the tasks to yours, or keep both?"))
        // Groceries, archived by the file, starts at Archive.
        tap("import-ticktick-clash-errands-merge")
        tap("import-ticktick-clash-errands-keep-both")
        tap("import-ticktick-start")
        await { fake.sent.isNotEmpty() }
        val e = fake.sent.single()
        assertEquals(0, e.getJSONArray("merge").length())
        // Untouched: as the preview started them.
        assertEquals(listOf("keep", "archive", "keep"), List(3) { e.getJSONArray("choices").getString(it) })
    }

    // @feature:import.ticktick
    // @feature:import.progress
    @Test
    fun nothingStartsWhileAnotherImportRuns() {
        val fake = Fake()
        val run = ImportRun()
        val vm = open(fake, FileImporter.TICKTICK, run)
        vm.files.open(FileImporter.TICKTICK) { listOf(file("backup.csv", "csv")) }
        await { shown("import-ticktick-preview") }
        node("import-ticktick-start").assertIsEnabled()
        // Pasted text's import (another source) runs: the picker and Import wait for it.
        run.start(ImportViewModel.PASTED, 3, "Groceries")
        await { runCatching { node("import-ticktick-start").assertIsNotEnabled() }.isSuccess }
        node("import-ticktick-file").assertIsNotEnabled()
        node("import-ticktick-list-0-omit").assertIsNotEnabled()
        tap("import-ticktick-start")
        vm.files.import("Personal")
        assertTrue(fake.sent.isEmpty())
        // Once it ended, they're back.
        run.end(1, 3, null)
        await { runCatching { node("import-ticktick-start").assertIsEnabled() }.isSuccess }
        node("import-ticktick-file").assertIsEnabled()
    }

    // @feature:import.ics
    @Test
    fun icsFilesThatArentOneSaySoByName() {
        val fake = Fake(
            """{"lists":[{"name":"Home","icon":null,"folder":null,"archived":false,"tasks":2}],"tasks":2,"clashes":[],
               "errors":[{"file":"events.ics","error":"noTasks"},{"file":"notes.txt","error":"notIt"}]}""",
        )
        val vm = open(fake, FileImporter.ICS)
        vm.files.open(FileImporter.ICS) { listOf(file("home.ics", "BEGIN:VCALENDAR"), file("events.ics", "x"), file("notes.txt", "y")) }
        await { shown("import-ics-preview") }
        assertEquals(3, fake.read.single().getJSONArray("files").length())
        assertTrue(said("events.ics has no tasks, only events."))
        assertTrue(said("notes.txt isn't an iCalendar file (.ics)."))
        assertEquals(1, count("import-ics-list"))
        tap("import-ics-start")
        await { fake.sent.isNotEmpty() }
        assertEquals("ics", fake.sent.single().getString("source"))
        assertEquals(3, fake.sent.single().getJSONArray("files").length())
    }

    // @feature:import.ticktick
    @Test
    fun aSlowReadOfAnEarlierPickDoesNotReplaceTheLaterOne() {
        val fake = Fake()
        val vm = open(fake, FileImporter.TICKTICK)
        val slow = CountDownLatch(1)
        vm.files.open(FileImporter.TICKTICK) {
            slow.await()
            listOf(file("old.csv", "old"))
        }
        vm.files.open(FileImporter.TICKTICK) { listOf(file("new.csv", "new")) }
        await { shown("import-ticktick-preview") }
        slow.countDown()
        await { fake.read.size == 2 }
        // Time for the earlier read to write, were it allowed to.
        Thread.sleep(200)
        tap("import-ticktick-start")
        await { fake.sent.isNotEmpty() }
        assertEquals("new", fake.sent.single().getJSONArray("files").getJSONObject(0).getString("text"))
    }

    // @feature:import.ticktick
    @Test
    fun filesTooBigForTheMemoryShowAsFailedAndDoNotCrash() {
        val fake = Fake()
        val vm = open(fake, FileImporter.TICKTICK)
        vm.files.open(FileImporter.TICKTICK) { listOf(PickedFile("huge.csv") { throw OutOfMemoryError() }) }
        await { shown("import-ticktick-error") }
        assertEquals(0, count("import-ticktick-preview"))
        assertTrue(fake.read.isEmpty())
    }

    // @feature:import.google-tasks
    @Test
    fun aFileThatIsntAGoogleExportSaysSoAndOffersNoImport() {
        val fake = Fake("""{"lists":[],"tasks":0,"clashes":[],"errors":[{"file":"photo.jpg","error":"notIt"}]}""")
        val vm = open(fake, FileImporter.GOOGLE)
        vm.files.open(FileImporter.GOOGLE) { listOf(file("photo.jpg", "nope")) }
        await { shown("import-google-error") }
        assertTrue(said("That doesn't look like a Google Tasks export (the zip from takeout.google.com with Tasks selected)."))
        assertEquals(0, count("import-google-preview"))
    }

    companion object {
        /** Work: Plans and Groceries (archived); Errands without a folder. Work's folder and Errands clash. */
        const val FOUND = """{"lists":[
            {"name":"Plans","icon":"emoji:🗺️","folder":"Work","archived":false,"tasks":3},
            {"name":"Groceries","icon":null,"folder":"Work","archived":true,"tasks":1},
            {"name":"Errands","icon":null,"folder":null,"archived":false,"tasks":2}],
            "tasks":6,
            "clashes":[{"key":"folder:work","name":"Work","kind":"folder","lists":[0,1]},{"key":"errands","name":"Errands","kind":"list","lists":[2]}],
            "errors":[]}"""
    }
}
