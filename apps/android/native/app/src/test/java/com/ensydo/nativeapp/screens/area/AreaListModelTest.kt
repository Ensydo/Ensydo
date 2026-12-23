package com.ensydo.nativeapp.screens.area

import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.list.ListStore
import com.ensydo.nativeapp.screens.list.ListViewModel
import com.ensydo.nativeapp.screens.list.ViewConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.map
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.ui.ListGlyph
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** An area's page in the List layout is the core's list screen of the area: its own tasks' parts, then a part per list. */
@RunWith(RobolectricTestRunner::class)
class AreaListModelTest {
    // @feature:areas.page
    @Test
    fun anAreasListScreenHasItsListsAsPartsAfterItsOwnTasks() {
        val m = ListModel.parse(JSONObject(areaList()))
        assertTrue(m.area)
        assertEquals(ListGlyph.Lucide::class, m.icon!!::class)
        assertEquals(listOf("none", "list:chores", "list:garden"), m.parts.map { it.key })
        assertNull(m.parts[0].head)
        val chores = m.parts[1].head as PartHead.Sublist
        assertEquals(Triple("chores", "Chores", "blue"), Triple(chores.id, chores.name, chores.color))
        assertNull((m.parts[2].head as PartHead.Sublist).color)
        assertEquals(listOf("c1", "c2", "c3"), m.parts[1].rows.map { it.task.id })
        assertEquals(2, m.parts[1].open)
        // Its own rows can be dragged; its lists' rows can't, and say whose they are.
        assertNull(sublistOf(m, "o1"))
        assertEquals("Chores", sublistOf(m, "c3"))
        assertEquals("Garden", sublistOf(m, "g0"))
        // A list isn't an area.
        assertFalse(ListModel.parse(JSONObject(areaList().replace("\"area\":true,", ""))).area)
    }

    // @feature:areas.page
    @Test
    fun aWindowOfItHasItsListsHeadings() {
        val m = ListModel.parse(JSONObject(areaListWindow))
        assertEquals(listOf("none", "list:chores"), m.parts.map { it.key })
        val head = m.parts[1].head as PartHead.Sublist
        assertEquals("chores" to "Chores", head.id to head.name)
        assertEquals("Chores", sublistOf(m, "c1"))
    }
}

/** A row as the core writes it. */
internal fun areaRow(id: String, list: String, name: String, depth: Int = 0) =
    """{"task":{"id":"$id","listId":"$list","listName":"$name","kind":"task","title":"Task $id","done":false,"cancelled":false,""" +
        """"hasNotes":false,"priority":0,"pinned":false,"start":null,"deadline":null},"depth":$depth}"""

private fun sublistHead(id: String, name: String, color: String?) =
    """{"kind":"sublist","id":"$id","name":"$name","icon":{"kind":"lucide","name":"list"},"color":${color?.let { "\"$it\"" } ?: "null"}}"""

/**
 * Area Home's list screen as the core writes it whole (screens/area.rs `add_lists`): its own task
 * o1, then Chores (a subtask under c2) and Garden; laid out as a board when [board]; with
 * [description] when there's one.
 */
internal fun areaList(board: Boolean = false, id: String = "home", name: String = "Home", description: String? = null) =
    """{"screen":"list","id":"$id","name":"$name","area":true,"icon":{"kind":"lucide","name":"house"},"color":"green",""" +
        (if (board) "\"layout\":\"board\"," else "") +
        (description?.let { "\"description\":${org.json.JSONObject.quote(it)}," } ?: "") +
        """"options":$areaOptions,"parts":[""" +
        """{"key":"none","head":null,"open":1,"rows":[${areaRow("o1", id, name)}]},""" +
        """{"key":"list:chores","head":${sublistHead("chores", "Chores", "blue")},"open":2,"rows":[${areaRow("c1", "chores", "Chores")},${areaRow("c2", "chores", "Chores")},${areaRow("c3", "chores", "Chores", 1)}]},""" +
        """{"key":"list:garden","head":${sublistHead("garden", "Garden", null)},"open":1,"rows":[${areaRow("g0", "garden", "Garden")}]}]}"""

/** The same read by windows: items 0 o1, 1 Chores' heading, 2 c1. */
private val areaListWindow =
    """{"screen":"list","id":"home","name":"Home","area":true,"options":$areaOptions,"count":3,"from":0,""" +
        """"parts":[{"key":"none","at":0,"rows":1,"open":1},{"key":"list:chores","head":{"head":${sublistHead("chores", "Chores", "blue")}},"at":2,"rows":1,"open":1}],""" +
        """"items":[{"row":${areaRow("o1", "home", "Home")}},{"head":${sublistHead("chores", "Chores", "blue")}},{"row":${areaRow("c1", "chores", "Chores")}}]}"""

/** The page's looks kept in memory (the app's are in its preferences). */
internal class AreaLooks(var look: ListLook = ListLook()) : ListStore {
    override fun look(listId: String) = look
    override fun saveLook(listId: String, look: ListLook) { this.look = look }
    override fun defaultView(): ViewConfig? = null
    override val defaultViews = MutableSharedFlow<ViewConfig>(replay = 1)
    override fun saveDefaultView(view: ViewConfig) {}
    override fun folded() = emptySet<String>()
    override fun saveFolded(keys: Set<String>) {}
}

/** The area page's view models as AreaRoutes makes them: its list screen, and its board read while it's laid out as one. */
internal fun areaModels(core: ScreenSource, id: String): Pair<ListViewModel, AreaViewModel> {
    val list = ListViewModel(core, id, AreaLooks(), Dispatchers.Default, boards = false)
    return list to AreaViewModel(core, id, list.look, list.state.map { (it as? ScreenState.Ready)?.model?.board == true })
}
