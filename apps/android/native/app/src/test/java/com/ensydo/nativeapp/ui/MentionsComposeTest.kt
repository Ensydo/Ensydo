package com.ensydo.nativeapp.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.CardModel
import java.util.concurrent.CopyOnWriteArrayList
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/** "Mentioned in" in the card's ⋯ sheet over a fake core: only when something links to the task, and a row opens it. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class MentionsComposeTest : NotesComposeTest() {
    private class Fake(val mentions: String) : ScreenSource {
        val keys = CopyOnWriteArrayList<String>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            keys.add(key)
            onChange()
            return AutoCloseable { }
        }

        override fun read(key: String): String? = mentions.takeIf { JSONObject(key).getString("screen") == "mentions" }

        override fun send(event: () -> JSONObject) {}
    }

    private val opened = CopyOnWriteArrayList<String>()
    private var counting by mutableStateOf(false)

    private fun tap(tag: String) = rule.onNode(hasTestTag(tag) and inSight).performClick()

    private fun show(core: Fake) = rule.setContent {
        EnsydoTheme {
            val entries = cardActionEntries(TaskRow("t1", "Kitchen worktop", done = false, listId = "l1"), CardModel("Kitchen worktop", ""), CardActionCalls(screens = core), counting = counting)
            CardMoreSheet(visible = true, entries = entries, onPick = { it.onClick() }, onDismiss = {}, onOpenTask = { opened.add(it) })
        }
    }

    // @feature:tasks.mentioned-in
    @Test
    fun whatLinksToATaskOpensFromItsMoreAndARowOpensIt() {
        val core = Fake(MODEL)
        show(core)
        tap("menu-more")
        rule.waitForIdle()
        // (While the card's ⋯ is closed nothing is read.)
        assertEquals(0, core.keys.size)
        assertEquals(0, count("menu-mentions"))
        counting = true
        await { rule.onAllNodes(hasText("Mentioned in (3)")).fetchSemanticsNodes().isNotEmpty() }
        tap("menu-mentions")
        await { count("mention") == 3 }
        assertEquals(1, rule.onAllNodes(hasText("Untitled")).fetchSemanticsNodes().size)
        // (The done one says so, not only by its icon.)
        assertEquals(1, rule.onAllNodes(hasContentDescription("Done"), useUnmergedTree = true).fetchSemanticsNodes().size)
        rule.onNode(hasText("Measurements") and inSight).performClick()
        assertEquals(listOf("t2"), opened.toList())
    }

    // @feature:tasks.mentioned-in
    @Test
    fun aTaskNothingLinksToHasNoEntry() {
        val core = Fake("""{"screen":"mentions","tasks":[]}""")
        show(core)
        tap("menu-more")
        counting = true
        await { core.keys.any { JSONObject(it).getString("screen") == "mentions" } }
        rule.waitForIdle()
        assertEquals(1, count("menu-activity"))
        assertEquals(0, count("menu-mentions"))
    }

    private companion object {
        const val MODEL = """{"screen":"mentions","tasks":[
            {"id":"t2","title":"Measurements","note":true,"done":false,"listId":"l2","listName":"Home"},
            {"id":"t3","title":"","note":false,"done":false,"listId":"l2","listName":"Home"},
            {"id":"t4","title":"Order the worktop","note":false,"done":true,"listId":"l2","listName":"Home"}]}"""
    }
}
