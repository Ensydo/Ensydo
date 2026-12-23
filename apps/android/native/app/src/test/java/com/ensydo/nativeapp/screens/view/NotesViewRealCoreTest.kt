package com.ensydo.nativeapp.screens.view

import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.ViewConfig
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The Notes view end to end on the real core (the Rust library on the JVM: `-PrustLib`; skipped
 * without it): the route's key with this device's look, the core's model read by windows,
 * [notesModel]. As the web's notes-view.spec: only notes, grouped by when they changed at first,
 * by their lists or not at all once chosen.
 */
// @feature:notes.view
@RunWith(RobolectricTestRunner::class)
class NotesViewRealCoreTest {
    private fun item(id: String, title: String, kind: String, list: String, body: String = "") = RealCore.record(
        id,
        JSONObject().put("kind", kind).put("title", title).put("order", "b$id").put("body", body),
        space = list,
    )

    private fun list(id: String, name: String, order: String) =
        RealCore.record(id, JSONObject().put("name", name).put("order", order), type = "list", space = id)

    @Test
    fun notesShowsEveryListsNotesAndGroupsThemByList() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val records = linkedMapOf(
            "ideas" to list("ideas", "Ideas", "a0"),
            "trips" to list("trips", "Trips", "a1"),
            "1" to item("1", "Garden", "note", "ideas", body = "Seeds\nand tools"),
            "2" to item("2", "Buy seeds", "task", "ideas"),
            "3" to item("3", "Alps", "note", "trips"),
        )
        RealCore(records).use { core ->
            core.start()
            fun model(look: ListLook): ViewPageModel {
                val key = Route.View(Route.ViewKind.Notes).keyOf(look)
                core.run(RealCore.screens("window").put("key", JSONObject(key)).put("from", 0).put("to", 60))
                core.run(RealCore.screens("show").put("key", JSONObject(key)))
                return notesModel(JSONObject(core.screen(key)))
            }
            val changed = model(ListLook())
            assertTrue(changed.windowed)
            assertEquals(NOTES, changed.kind)
            assertEquals("changed", changed.options.group)
            assertEquals(setOf("Garden", "Alps"), changed.parts.flatMap { p -> p.rows.map { it.task.title } }.toSet())
            // A note's first lines, under its title.
            assertEquals("Seeds\nand tools", changed.parts.flatMap { it.rows }.first { it.task.title == "Garden" }.description)

            val byList = model(ListLook(view = ViewConfig("list", "title", "asc")))
            assertEquals(listOf("Ideas", "Trips"), byList.parts.map { (it.head as PartHead.Group).listName })
            assertEquals(listOf(listOf("Garden"), listOf("Alps")), byList.parts.map { p -> p.rows.map { it.task.title } })

            val none = model(ListLook(view = ViewConfig("none", "title", "asc")))
            assertEquals(listOf("Alps", "Garden"), none.parts.flatMap { p -> p.rows.map { it.task.title } })
        }
    }
}
