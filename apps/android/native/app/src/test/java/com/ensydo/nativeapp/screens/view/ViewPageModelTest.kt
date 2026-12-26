package com.ensydo.nativeapp.screens.view

import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.DoneKind
import com.ensydo.nativeapp.screens.list.DoneSplit
import com.ensydo.nativeapp.screens.list.PartHead
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class ViewPageModelTest {
    private fun row(id: String, done: Boolean = false) =
        """{"id":"$id","listId":"w","listName":"Work","kind":"task","title":"Task $id","done":$done,"cancelled":false,""" +
            """"hasNotes":false,"priority":0,"pinned":false,"start":null,"deadline":null}"""

    private fun options(done: String) =
        """{"group":"none","sort":"due","dir":"asc","dirApplies":true,"doneMode":"$done","groupings":["none","list"],"sortings":["due"],""" +
            """"lines":2,"lineChoices":[1,2,0],"notes":false,"view":{"group":"none","sort":"due","dir":"asc"}}"""

    /** As the core writes it whole (screens/views.rs `ViewScreen`): one group without a heading, by due date. */
    // @feature:tags.view
    @Test
    fun readsATagsViewWhole() {
        val json = JSONObject(
            """{"screen":"view","view":{"kind":"tag","tag":"work"},"name":null,"options":${options("off")},""" +
                """"groups":[{"key":{"kind":"all"},"listName":null,"rows":[${row("a")},${row("b")}]}],""" +
                """"done":[${row("d", true)}],"offersDone":true}""",
        )
        val model = ViewPageModel.parse(json)
        assertEquals("tag", model.kind)
        assertNull(model.name)
        assertFalse(model.windowed)
        assertTrue(model.offersDone)
        assertEquals(DoneMode.Off, model.options.doneMode)
        // Grouping none: one part, no heading; the completed ones aren't shown with the chip off.
        assertEquals(1, model.parts.size)
        assertNull(model.parts[0].head)
        assertEquals(listOf("a", "b"), model.parts[0].rows.map { it.task.id })
        assertEquals(2, model.parts[0].open)
        assertEquals(1, model.doneCount)
        assertFalse(model.empty)
    }

    /** Grouped by list, each group is named by its list; the Completed section closes it. */
    @Test
    fun namesAListsGroupAndKeepsTheCompletedSection() {
        val json = JSONObject(
            """{"screen":"view","view":{"kind":"tag","tag":"work"},"name":null,"options":${options("section")},""" +
                """"groups":[{"key":{"kind":"pinned"},"listName":null,"rows":[${row("p")}]},""" +
                """{"key":{"kind":"list","id":"w"},"listName":"Work","rows":[${row("a")}]}],""" +
                """"done":[${row("d", true)}],"offersDone":true}""",
        )
        val model = ViewPageModel.parse(json)
        assertEquals(listOf("pinned", "list:w", "done"), model.parts.map { it.key })
        assertEquals(PartHead.Pinned, model.parts[0].head)
        assertEquals(PartHead.Group("list", null, 0, 0, null, "Work", "w"), model.parts[1].head)
        assertEquals(PartHead.Completed, model.parts[2].head)
        assertEquals(listOf("d"), model.parts[2].rows.map { it.task.id })
        assertEquals(1, model.parts[2].open)
    }

    /** Read by windows (screens/window.rs): the parts' sizes, the window's rows, placeholders for the rest. */
    // @feature:tags.view
    @Test
    fun readsAWindowWithPlaceholdersAround() {
        val json = JSONObject(
            """{"screen":"view","view":{"kind":"tag","tag":"work"},"name":null,"options":${options("section")},"offersDone":true,""" +
                """"count":11,"doneCount":2,"from":4,""" +
                """"parts":[{"head":{"group":{"key":{"kind":"all"},"listName":null}},"at":1,"rows":7,"open":7},""" +
                """{"head":{"done":{"count":2}},"at":9,"rows":2,"open":0}],""" +
                """"items":[${listOf("c", "d", "e").joinToString(",") { """{"task":${row(it)}}""" }}]}""",
        )
        val model = ViewPageModel.parse(json)
        assertTrue(model.windowed)
        assertEquals(11, model.count)
        assertEquals(2, model.doneCount)
        val all = model.parts[0]
        assertEquals("all", all.key)
        assertNull(all.head)
        assertEquals(7, all.rows.size)
        assertTrue(all.rows[2].placeholder)
        assertEquals(listOf("c", "d", "e"), (3..5).map { all.rows[it].task.id })
        assertTrue(all.rows[6].placeholder)
        val done = model.parts[1]
        assertEquals(PartHead.Completed, done.head)
        assertEquals(2, done.open)
        assertEquals(9, done.at)
        assertNull(done.completed)
    }

    /** Completed with won't-do tasks counts them apart, and says which kind its rows are. */
    // @feature:tasks.wont-do
    @Test
    fun readsCompletedsCountsOfEachKind() {
        val json = JSONObject(
            """{"screen":"view","view":{"kind":"tag","tag":"work"},"name":null,"options":${options("section")},"offersDone":true,""" +
                """"count":3,"doneCount":5,"from":0,""" +
                """"parts":[{"head":{"done":{"count":5}},"at":1,"rows":2,"open":0,"completed":{"done":3,"wontdo":2,"kind":"wontdo"}}],"items":[]}""",
        )
        val done = ViewPageModel.parse(json).parts.single()
        assertEquals(DoneSplit(done = 3, wontDo = 2, kind = DoneKind.WontDo), done.completed)
        assertEquals(2, done.rows.size)
    }

    /** The page's list items back to the core's: the header, then rows (no heading for `all`), a gap and Completed's heading. */
    @Test
    fun mapsTheRowsOnScreenToTheCoresItems() {
        val json = JSONObject(
            """{"screen":"view","view":{"kind":"tag","tag":"work"},"name":null,"options":${options("section")},"offersDone":true,""" +
                """"count":11,"doneCount":2,"from":0,""" +
                """"parts":[{"head":{"group":{"key":{"kind":"all"},"listName":null}},"at":1,"rows":7,"open":7},""" +
                """{"head":{"done":{"count":2}},"at":9,"rows":2,"open":0}],"items":[]}""",
        )
        val model = ViewPageModel.parse(json)
        // 0 header, 1-7 the rows, 8 gap, 9 Completed's heading, 10-11 its rows.
        assertEquals(listOf(1, 9), partStarts(model).map { it.first })
        assertEquals(listOf(9), partStarts(model).filter { it.second != null }.map { it.first })
        assertEquals(1..7, coreRange(model, 0, 7))
        assertEquals(7..10, coreRange(model, 7, 11))
        assertNull(coreRange(model, 0, 0))
    }

    /** The route's key is JSON the core reads: a tag with quotes stays one string. */
    // @feature:tags.view
    @Test
    fun theRoutesKeyEscapesTheTag() {
        val key = JSONObject(requireNotNull(Route.Tag("say \"hi\"/now").coreKey))
        assertEquals("view", key.getString("screen"))
        assertEquals("tag", key.getJSONObject("view").getString("kind"))
        assertEquals("say \"hi\"/now", key.getJSONObject("view").getString("tag"))
    }

    /** A saved filter's model names it and carries its description, whole or read by windows; a tag's has none. */
    // @feature:notes.list-description
    @Test
    fun readsASavedFiltersIdAndDescription() {
        val whole = ViewPageModel.parse(
            JSONObject(
                """{"screen":"view","view":{"kind":"filter","id":"f1"},"name":"Focus","description":"Only **now**",""" +
                    """"options":${options("off")},"groups":[{"key":{"kind":"all"},"listName":null,"rows":[${row("a")}]}],"done":[],"offersDone":true}""",
            ),
        )
        assertTrue(whole.filter)
        assertEquals("f1", whole.id)
        assertEquals("Focus", whole.name)
        assertEquals("Only **now**", whole.description)
        val windowed = ViewPageModel.parse(
            JSONObject(
                """{"screen":"view","view":{"kind":"filter","id":"f1"},"name":"Focus","description":"Only **now**","options":${options("off")},""" +
                    """"offersDone":true,"count":1,"doneCount":0,"from":0,""" +
                    """"parts":[{"head":{"group":{"key":{"kind":"all"},"listName":null}},"at":0,"rows":1,"open":1}],"items":[{"task":${row("a")}}]}""",
            ),
        )
        assertTrue(windowed.windowed)
        assertEquals("f1", windowed.id)
        assertEquals("Only **now**", windowed.description)
        // Without one (the core leaves it out), and a tag's view.
        val none = ViewPageModel.parse(
            JSONObject(
                """{"screen":"view","view":{"kind":"filter","id":"f1"},"name":"Focus","options":${options("off")},"groups":[],"done":[],"offersDone":true}""",
            ),
        )
        assertEquals("", none.description)
        val tag = ViewPageModel.parse(
            JSONObject("""{"screen":"view","view":{"kind":"tag","tag":"work"},"name":null,"options":${options("off")},"groups":[],"done":[],"offersDone":true}"""),
        )
        assertFalse(tag.filter)
        assertNull(tag.id)
    }

    /** A saved filter's page item: its description sits between the header and the rows. */
    // @feature:notes.list-description
    @Test
    fun aSavedFiltersRowsComeAfterItsDescription() {
        val json = JSONObject(
            """{"screen":"view","view":{"kind":"filter","id":"f1"},"name":"Focus","options":${options("section")},"offersDone":true,""" +
                """"count":11,"doneCount":2,"from":0,""" +
                """"parts":[{"head":{"group":{"key":{"kind":"all"},"listName":null}},"at":1,"rows":7,"open":7},""" +
                """{"head":{"done":{"count":2}},"at":9,"rows":2,"open":0}],"items":[]}""",
        )
        val model = ViewPageModel.parse(json)
        // 0 header, 1 the description, 2-8 the rows, 9 gap, 10 Completed's heading, 11-12 its rows.
        assertEquals(listOf(10), partStarts(model).filter { it.second != null }.map { it.first })
        assertEquals(1..7, coreRange(model, 0, 8))
        assertNull(coreRange(model, 0, 1))
    }

    /** A saved filter's route key is the core's `ViewKind::Filter`. */
    // @feature:notes.list-description
    @Test
    fun aSavedFiltersRouteKeyNamesIt() {
        val key = JSONObject(Route.Filter("f1").coreKey)
        assertEquals("view", key.getString("screen"))
        assertEquals("filter", key.getJSONObject("view").getString("kind"))
        assertEquals("f1", key.getJSONObject("view").getString("id"))
    }
}
