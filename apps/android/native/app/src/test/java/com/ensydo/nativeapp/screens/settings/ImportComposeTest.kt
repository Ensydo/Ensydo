package com.ensydo.nativeapp.screens.settings

import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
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

/**
 * Settings › Import over a fake core: pasted text read as it's typed and imported into a new list
 * named after its heading; a Todoist account read with a token (the field empties), imported, its
 * progress and how it ended shown; a token Todoist refuses says so; a failed paste import keeps
 * the text; a failed read never shows its message.
 */
// A tall phone: the page's rows all on screen, as the Settings list scrolls them there.
@Config(qualifiers = "w412dp-h1400dp")
class ImportComposeTest : NotesComposeTest() {
    /** The core: its import readers' answers, and the events sent. */
    private class Fake : ScreenSource {
        val sent = CopyOnWriteArrayList<JSONObject>()
        val pastedInputs = CopyOnWriteArrayList<String>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable = AutoCloseable {}
        override fun read(key: String): String? = null
        override fun send(event: () -> JSONObject) {
            sent.add(event())
        }

        override fun importPasted(input: String): String {
            pastedInputs.add(JSONObject(input).getString("text"))
            return """{"title":"Groceries","count":3,"sections":1,"lists":[{"id":"l1","name":"Home"}],"rows":[
                {"title":"Milk","depth":0,"section":null,"done":false,"start":null,"tags":[],"priority":0},
                {"title":"Oat milk","depth":1,"section":null,"done":false,"start":null,"tags":["shop"],"priority":2},
                {"title":"Bread","depth":0,"section":"Later","done":true,"start":{"date":"2026-12-24","days":1,"thisYear":true,"time":null},"tags":[],"priority":0}]}"""
        }

        override fun importTodoist(input: String): String = """{"lists":3,"tasks":8,"clashes":[]}"""
    }

    private fun tap(tag: String) = rule.onAllNodes(hasTestTag(tag) and inSight, useUnmergedTree = true)[0].performClick()

    private fun type(tag: String, text: String) = rule.onAllNodes(hasTestTag(tag) and inSight)[0].performTextInput(text)

    private fun shown(tag: String) = rule.onAllNodes(hasTestTag(tag) and inSight, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    private fun open(fake: Fake, todoist: TodoistReader = TodoistReader { JSONObject().put("projects", org.json.JSONArray()) }): ImportViewModel {
        val vm = ImportViewModel(fake, ImportRun(), todoist)
        rule.setContent { EnsydoTheme { ImportSettings(vm, onOpenList = {}) } }
        await { shown("import-sources") }
        return vm
    }

    // @feature:import.text
    @Test
    fun pastedTextIsPreviewedAndImportedIntoANewListNamedAfterItsHeading() {
        val fake = Fake()
        val vm = open(fake)
        tap("import-source-pasted")
        type("import-pasted-text", "# Groceries\n- Milk\n  - Oat milk #shop !!\n## Later\n- [x] Bread tomorrow")
        await { count("import-pasted-row") == 3 }
        assertTrue(rule.onAllNodes(hasText("3 tasks · 1 section")).fetchSemanticsNodes().isNotEmpty())
        tap("import-pasted-start")
        await { fake.sent.isNotEmpty() }
        val e = fake.sent.single()
        assertEquals("import", e.getString("feature"))
        assertEquals("pasted", e.getString("event"))
        assertTrue(e.isNull("target"))
        assertEquals("Groceries", e.getString("name"))
        assertTrue(e.getString("text").startsWith("# Groceries"))
        // The core's Done.
        vm.run.end(1, 3, null)
        await { shown("import-pasted-done") }
        rule.onAllNodes(hasTestTag("import-pasted-done"), useUnmergedTree = true)[0].assertTextEquals("Added 3 tasks to Groceries.")
        // Imported: the text goes.
        await { vm.text.value.isEmpty() }
    }

    // @feature:import.text
    @Test
    fun aFailedPastedImportKeepsTheTextToTryAgain() {
        val fake = Fake()
        val vm = open(fake)
        tap("import-source-pasted")
        type("import-pasted-text", "- Milk")
        await { count("import-pasted-row") == 3 }
        tap("import-pasted-start")
        await { fake.sent.isNotEmpty() }
        // The text stays while it runs, and after the core's Done with an error.
        assertEquals("- Milk", vm.text.value)
        vm.run.end(0, 0, "the engine isn't open")
        await { shown("import-pasted-error") }
        assertEquals("- Milk", vm.text.value)
        assertTrue(shown("import-pasted-start"))
    }

    // @feature:import.text
    @Test
    fun pastedTextGoesIntoAListPickedHere() {
        val fake = Fake()
        open(fake)
        tap("import-source-pasted")
        type("import-pasted-text", "Milk")
        await { count("import-pasted-row") == 3 }
        tap("import-pasted-target")
        await { shown("import-pasted-target-l1") }
        tap("import-pasted-target-l1")
        await { count("import-pasted-name") == 0 }
        tap("import-pasted-start")
        await { fake.sent.isNotEmpty() }
        assertEquals("l1", fake.sent.single().getString("target"))
    }

    // @feature:import.todoist
    // @feature:import.progress
    @Test
    fun aTodoistAccountIsReadWithItsTokenImportedAndItsProgressShown() {
        val fake = Fake()
        val tokens = CopyOnWriteArrayList<String>()
        val vm = open(fake, TodoistReader { tokens.add(it); JSONObject().put("projects", org.json.JSONArray()) })
        tap("import-source-todoist")
        type("import-todoist-token", "secret-token")
        tap("import-todoist-read")
        await { shown("import-todoist-preview") }
        assertEquals(listOf("secret-token"), tokens)
        assertTrue(rule.onAllNodes(hasText("Found 3 lists with 8 tasks.")).fetchSemanticsNodes().isNotEmpty())
        // The token is gone from the field once read.
        assertTrue(rule.onAllNodes(hasText("secret-token", substring = true)).fetchSemanticsNodes().isEmpty())
        tap("import-todoist-start")
        await { fake.sent.isNotEmpty() }
        val e = fake.sent.single()
        assertEquals("todoist", e.getString("event"))
        assertEquals(0, e.getJSONArray("merge").length())
        assertTrue(e.getJSONObject("data").has("projects"))
        vm.run.progress(4, 8)
        await { shown("import-todoist-progress") }
        rule.onAllNodes(hasTestTag("import-todoist-progress-count"), useUnmergedTree = true)[0].assertTextEquals("4 of 8 tasks")
        vm.run.end(3, 8, null)
        await { shown("import-todoist-done") && !shown("import-todoist-progress") }
        rule.onAllNodes(hasTestTag("import-todoist-done"), useUnmergedTree = true)[0].assertTextEquals("Imported: 3 new lists, 8 tasks.")
    }

    // @feature:import.todoist
    @Test
    fun aTokenTodoistRefusesSaysSo() {
        open(Fake(), TodoistReader { throw TodoistAuthException() })
        tap("import-source-todoist")
        type("import-todoist-token", "wrong")
        tap("import-todoist-read")
        await { shown("import-todoist-error") }
        assertEquals(0, count("import-todoist-preview"))
    }

    /** A failure's own message (a header's error carries the token) is never shown. */
    // @feature:import.todoist
    @Test
    fun aFailedReadNeverShowsItsMessage() {
        open(Fake(), TodoistReader { throw IllegalArgumentException("Unexpected char in header value: Bearer secret-token") })
        tap("import-source-todoist")
        type("import-todoist-token", "secret-token")
        tap("import-todoist-read")
        await { shown("import-todoist-error") }
        assertTrue(rule.onAllNodes(hasText("secret-token", substring = true) and !hasSetTextAction()).fetchSemanticsNodes().isEmpty())
        assertTrue(rule.onAllNodes(hasText("Couldn't reach Todoist. Check your connection and try again.")).fetchSemanticsNodes().isNotEmpty())
    }
}
