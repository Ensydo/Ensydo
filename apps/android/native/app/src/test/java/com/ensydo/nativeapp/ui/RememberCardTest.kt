package com.ensydo.nativeapp.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.CardModel
import java.util.concurrent.ConcurrentHashMap
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The open card's task, read from the core ([rememberCard]), while the card goes on with another one. */
class RememberCardTest : NotesComposeTest() {
    private val core = object : ScreenSource {
        private val models = ConcurrentHashMap<String, String>()
        private val watchers = ConcurrentHashMap<String, () -> Unit>()

        fun says(id: String, model: String) {
            val key = Route.Card(id).coreKey
            models[key] = model
            watchers[key]?.invoke()
        }

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            watchers[key] = onChange
            onChange()
            return AutoCloseable { watchers.remove(key) }
        }

        override fun read(key: String) = models[key]
        override fun send(event: () -> JSONObject) = Unit
    }

    private var task by mutableStateOf("old")
    private var card: CardModel? = null
    private var gone = 0

    private fun there(title: String) = """{"screen":"task","row":{"id":"t","title":"$title","done":false}}"""

    private fun shows(title: String) = rule.waitUntil(10_000) { rule.runOnIdle { card?.title == title } }

    /**
     * Moved to another list, the card closed by itself: what the old task's screen had last said
     * counted for the new one, so the core's "not there yet" looked like a task that went (OUMnxrsm).
     */
    // @feature:tasks.move
    @Test
    fun aMovedTasksCardStaysWhileTheCoreHasYetToReadTheNewOne() {
        core.says("old", there("Buy milk"))
        core.says("new", """{"screen":"missing"}""")
        rule.setContent { card = rememberCard(core, task) { gone++ } }
        shows("Buy milk")

        rule.runOnIdle { task = "new" }
        // (Its view model reads on a thread of its own.)
        repeat(20) {
            rule.waitForIdle()
            Thread.sleep(10)
        }
        assertEquals("the card closed", 0, gone)
        assertNull("the old task's card", rule.runOnIdle { card })

        core.says("new", there("Buy oat milk"))
        shows("Buy oat milk")
        assertEquals(0, gone)

        // Once it was there, it can go.
        core.says("new", """{"screen":"missing"}""")
        rule.waitUntil(10_000) { rule.runOnIdle { gone == 1 } }
    }
}
