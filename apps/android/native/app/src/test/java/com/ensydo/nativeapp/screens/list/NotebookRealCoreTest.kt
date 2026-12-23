package com.ensydo.nativeapp.screens.list

import com.ensydo.nativeapp.screens.RealCore
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * A notebook end to end on the real core (skipped without `-PrustLib`): the list's look with View
 * options' Notebook, the core's model read whole and by windows: each note with its first
 * lines (the web's notebook.spec).
 */
// @feature:notes.notebook
@RunWith(RobolectricTestRunner::class)
class NotebookRealCoreTest {
    private fun item(id: String, title: String, kind: String, body: String = "") = RealCore.record(
        id,
        JSONObject().put("kind", kind).put("title", title).put("order", "b$id").put("body", body),
        space = "ideas",
    )

    @Test
    fun aNotebooksNotesShowTheirFirstLines() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val records = linkedMapOf(
            "ideas" to RealCore.record("ideas", JSONObject().put("name", "Ideas").put("order", "a0"), type = "list", space = "ideas"),
            "1" to item("1", "Garden", "note", body = "Seeds\nand tools\nand more\nand a fourth"),
            "2" to item("2", "Buy seeds", "task", body = "At the shop"),
        )
        RealCore(records).use { core ->
            core.start()
            fun model(look: ListLook, windowed: Boolean): ListModel {
                val key = listKey("ideas", look)
                if (windowed) core.run(RealCore.screens("window").put("key", JSONObject(key)).put("from", 0).put("to", 60))
                core.run(RealCore.screens("show").put("key", JSONObject(key)))
                return ListModel.parse(JSONObject(core.screen(key)))
            }
            val plain = model(ListLook(), windowed = false)
            assertFalse(plain.notebook)
            for (windowed in listOf(false, true)) {
                val book = model(ListLook().withPreset("notebook"), windowed)
                assertTrue(book.notebook)
                assertEquals(windowed, book.windowed)
                val rows = book.parts.flatMap { it.rows }
                // Three lines of a note's text, each on its own; a task's description as before (off).
                assertEquals("Seeds\nand tools\nand more", rows.first { it.task.title == "Garden" }.description)
                assertNull(rows.first { it.task.title == "Buy seeds" }.description)
            }
        }
    }
}
