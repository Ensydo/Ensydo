package com.ensydo.nativeapp.screens.area

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import java.util.concurrent.CopyOnWriteArrayList

/** An area laid out as a board (View options' Layout): a column per list with its sections inside; a column's heading opens its list. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class AreaBoardComposeTest : NotesComposeTest() {
    /** The core: area Work, a board while the key's look says so. */
    private class Fake : ScreenSource {
        val watched = CopyOnWriteArrayList<String>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            watched.add(key)
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String? {
            val k = JSONObject(key)
            val board = k.optJSONObject("look")?.optString("layout") == "board"
            return when (k.optString("screen")) {
                "area" -> if (board) areaWhole.replaceFirst("\"lists\":[", "\"layout\":\"board\",\"options\":$areaOptions,\"lists\":[")
                else areaWhole.replaceFirst("\"lists\":[", "\"options\":$areaOptions,\"lists\":[")
                "areaBoard" -> areaBoardJson
                else -> null
            }
        }

        override fun send(event: () -> JSONObject) {}
    }

    private val core = Fake()
    private val ui = Chrome()
    private val opened = mutableListOf<String>()

    private fun app() = rule.setContent {
        EnsydoTheme {
            AreaScreen(androidx.compose.runtime.remember { AreaViewModel(core, "work") }, ui, onOpenList = { opened += it }, onOpenTask = {}, onCheck = { _, _ -> }, onMissing = {})
        }
    }

    // @feature:areas.board
    @Test
    fun viewOptionsLayOutTheAreaAsABoardWithAColumnPerList() {
        app()
        await { count("area-list-chores") > 0 }
        // View options › Layout › Board: the area's board, its first list's column on the phone's page.
        rule.onNodeWithTag("view-options").performClick()
        await { count("view-layout-board") > 0 }
        rule.onNodeWithTag("view-layout-board").performClick()
        await { count("area-column-site") > 0 }
        assertTrue(core.watched.any { JSONObject(it).optString("screen") == "areaBoard" })
        rule.onNodeWithTag("area-column-open-site").assertIsDisplayed()
        // Its sections inside, each named; its cards with their subtasks.
        rule.onNodeWithTag("area-section-site-sec:d").assertIsDisplayed()
        rule.onNodeWithTag("card-cms").assertIsDisplayed()
        rule.onNodeWithTag("task-sub").assertIsDisplayed()
        // The column's heading opens its list (once View options is closed: its card lies over the board).
        rule.runOnIdle { ui.headerMenu = null }
        rule.onNodeWithTag("area-column-open-site").performClick()
        rule.waitForIdle()
        assertEquals(listOf("site"), opened)
    }
}
