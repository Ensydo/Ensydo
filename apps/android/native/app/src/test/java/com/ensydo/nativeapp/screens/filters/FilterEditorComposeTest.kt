package com.ensydo.nativeapp.screens.filters

import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.await
import com.ensydo.nativeapp.ui.EnsydoTheme
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The saved filter editor: what its chips show and send, and that Save sends the draft with the name as typed. */
class FilterEditorComposeTest : NotesComposeTest() {
    private val sample = JSONObject(javaClass.getResource("/filter-editor.json")!!.readText())
    private val changes = mutableListOf<String>()
    private val saved = mutableListOf<String>()

    private fun show(which: String) = rule.setContent {
        EnsydoTheme {
            Column { FilterEditor(FilterEditorModel.parse(sample.getJSONObject(which)), onChange = { changes += it().toString() }, onSave = { saved += it }) }
        }
    }

    // @feature:views.saved-filters
    @Test
    fun aNewFilterSavesOnceItHasAName() {
        show("new")
        rule.onNodeWithTag("filter-save").assertIsNotEnabled()
        rule.onNodeWithTag("filter-name").performTextInput("This week")
        rule.onNodeWithTag("filter-save").assertIsEnabled().performClick()
        assertEquals(listOf("This week"), saved)
    }

    // @feature:views.saved-filters
    @Test
    fun eachRowSendsItsTap() {
        show("edit")
        for (tag in listOf("filter-tag-phone", "filter-tags-any", "filter-list-l2", "filter-priority-0", "filter-start-today", "filter-deadline-later", "filter-assignee-none", "filter-status-done")) {
            rule.onNodeWithTag(tag).performScrollTo().performClick()
        }
        assertEquals(
            listOf(
                """{"change":"tag","tag":"phone"}""",
                """{"change":"tagsAll","all":false}""",
                """{"change":"list","id":"l2"}""",
                """{"change":"priority","priority":0}""",
                """{"change":"date","rule":"start","date":"today"}""",
                """{"change":"date","rule":"deadline","date":"later"}""",
                """{"change":"assignee","who":"none"}""",
                """{"change":"status","status":"done"}""",
            ),
            changes,
        )
    }

    // @feature:views.saved-filters
    @Test
    fun theChipsShowTheFiltersRules() {
        show("edit")
        rule.onNodeWithTag("filter-list-l1").performScrollTo().assertIsSelected()
        rule.onNodeWithTag("filter-list-l2").assertIsNotSelected()
        rule.onNodeWithTag("filter-list-inbox").assertTextEquals("Inbox")
        rule.onNodeWithTag("filter-priority-3").performScrollTo().assertIsSelected()
        rule.onNodeWithTag("filter-start-next7").performScrollTo().assertIsSelected()
        rule.onNodeWithTag("filter-assignee-me").performScrollTo().assertIsSelected().assertTextEquals("Not me")
        rule.onNodeWithTag("filter-status-all").performScrollTo().assertIsSelected()
    }

    // @feature:views.saved-filters
    @Test
    fun theIconIsTheSheetsSecondPage() {
        show("edit")
        rule.onNodeWithTag("filter-icon-button").performClick()
        rule.onNodeWithTag("icon-reset").performClick()
        assertEquals(listOf("""{"change":"icon","icon":null}"""), changes)
        rule.onNodeWithTag("filter-name").assertIsDisplayed()
    }

    // @feature:views.saved-filters
    @Test
    fun theSheetSavesWithTheTapsBeforeItAndCloses() {
        val asked = CopyOnWriteArrayList<JSONObject>()
        val sent = CopyOnWriteArrayList<JSONObject>()
        val host = FilterEditorHost(object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit) = AutoCloseable { }
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) { sent += event() }
            override fun filterEditor(input: String): String {
                asked += JSONObject(input)
                return sample.getJSONObject(if (asked.size == 1) "new" else "edit").toString()
            }
        })
        rule.setContent { EnsydoTheme { FilterEditorSheet(host) } }
        rule.runOnUiThread { host.open(null) }
        // (Asked isn't answered yet: the fields come with the core's answer.)
        rule.await { rule.onAllNodesWithTag("filter-name").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("filter-name").performTextInput("Mine")
        rule.onNodeWithTag("filter-list-l1").performScrollTo().performClick()
        rule.onNodeWithTag("filter-save").performClick()
        rule.await { sent.isNotEmpty() && host.open.value == null }
        assertEquals("start", asked[0].getString("op"))
        assertEquals(sample.getJSONObject("new").getJSONObject("draft").toString(), asked[1].getJSONObject("draft").toString())
        assertEquals("""{"change":"list","id":"l1"}""", asked[1].getJSONObject("change").toString())
        // The core's draft after the tap, with the name as typed.
        val draft = sent.single().getJSONObject("draft")
        assertEquals("saveFilter", sent.single().getString("event"))
        assertEquals("Mine", draft.getString("name"))
        assertEquals("[\"l1\"]", draft.getJSONArray("lists").toString())
        assertNull(host.open.value)
    }

    /** The core's draft goes back whole, what the editor opened with too: the core saves only what differs from it (zrVb0iBW). */
    // @feature:views.saved-filters
    @Test
    fun theDraftGoesBackWithWhatTheEditorOpenedWith() {
        val asked = CopyOnWriteArrayList<JSONObject>()
        val sent = CopyOnWriteArrayList<JSONObject>()
        val editor = JSONObject(sample.getJSONObject("edit").toString())
        val opened = JSONObject(editor.getJSONObject("draft").toString()).apply { remove("opened") }.put("name", "Before").put("later", 1)
        editor.getJSONObject("draft").put("opened", opened)
        val host = FilterEditorHost(object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit) = AutoCloseable { }
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) { sent += event() }
            override fun filterEditor(input: String): String {
                asked += JSONObject(input)
                return editor.toString()
            }
        })
        rule.setContent { EnsydoTheme { FilterEditorSheet(host) } }
        rule.runOnUiThread { host.open("f1") }
        rule.await { rule.onAllNodesWithTag("filter-name").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("filter-list-l1").performScrollTo().performClick()
        rule.onNodeWithTag("filter-save").performClick()
        rule.await { sent.isNotEmpty() }
        for (draft in listOf(asked[1], sent.single()).map { it.getJSONObject("draft") }) {
            assertEquals(opened.toString(), draft.getJSONObject("opened").toString())
        }
    }

    // The core still busy with a chip's tap: Save tapped twice makes one filter, and the sheet dismissed right after doesn't lose it.
    // @feature:views.saved-filters
    @Test
    fun aSaveGoesThroughOnceThoughTheSheetClosesFirst() {
        val asked = CopyOnWriteArrayList<JSONObject>()
        val sent = CopyOnWriteArrayList<JSONObject>()
        val busy = CountDownLatch(1)
        val host = FilterEditorHost(object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit) = AutoCloseable { }
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) { sent += event() }
            override fun filterEditor(input: String): String {
                asked += JSONObject(input)
                if (asked.size > 1) busy.await()
                return sample.getJSONObject(if (asked.size == 1) "new" else "edit").toString()
            }
        })
        rule.setContent { EnsydoTheme { FilterEditorSheet(host) } }
        rule.runOnUiThread { host.open(null) }
        // (Asked isn't answered yet: the fields come with the core's answer.)
        rule.await { rule.onAllNodesWithTag("filter-name").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("filter-name").performTextInput("Mine")
        rule.onNodeWithTag("filter-list-l1").performScrollTo().performClick()
        rule.await { asked.size == 2 }
        rule.onNodeWithTag("filter-save").performClick()
        rule.onNodeWithTag("filter-save").performClick()
        // Closed, and another opened: the first one's save must not close it.
        var next: FilterEditorHost.Open? = null
        rule.runOnUiThread {
            host.close()
            host.open(null)
            next = host.open.value
        }
        busy.countDown()
        rule.await { asked.size == 3 && sent.isNotEmpty() }
        rule.waitForIdle()
        assertEquals(listOf("Mine"), sent.map { it.getJSONObject("draft").getString("name") })
        assertEquals("[\"l1\"]", sent.single().getJSONObject("draft").getJSONArray("lists").toString())
        assertEquals(next, host.open.value)
    }

    // @feature:views.saved-filters
    @Test
    fun anEditorOnAFilterThatsGoneCloses() {
        val host = FilterEditorHost(object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit) = AutoCloseable { }
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) = Unit
            override fun filterEditor(input: String): String? = null
        })
        rule.setContent { EnsydoTheme { FilterEditorSheet(host) } }
        rule.runOnUiThread { host.open("gone") }
        rule.await { host.open.value == null }
    }
}
