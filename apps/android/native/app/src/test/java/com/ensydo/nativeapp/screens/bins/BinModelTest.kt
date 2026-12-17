package com.ensydo.nativeapp.screens.bins

import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.List
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The core's Archive and Trash models (screens/bins.rs) as the app reads them. */
@RunWith(RobolectricTestRunner::class)
class BinModelTest {
    // @feature:lists.archive
    @Test
    fun readsTheArchivesLists() {
        val m = BinModel.parse(
            JSONObject(
                """{"screen":"archive","lists":[{"id":"l1","name":"Garden","icon":{"kind":"emoji","emoji":"🌱"},"color":"green","tasks":3},""" +
                    """{"id":"l2","name":"","icon":{"kind":"lucide","name":"nope"},"color":null,"tasks":0}]}""",
            ),
        )
        assertEquals(
            listOf(
                BinList("l1", "Garden", ListGlyph.Emoji("🌱"), "green", 3, null),
                BinList("l2", "", ListGlyph.Lucide(LucidePaths.List), null, 0, null),
            ),
            m.lists,
        )
    }

    // @feature:lists.delete
    @Test
    fun readsTheTrashsDaysLeft() {
        val m = BinModel.parse(
            JSONObject("""{"screen":"trash","lists":[{"id":"l3","name":"Old","icon":{"kind":"lucide","name":"list"},"color":null,"tasks":12,"daysLeft":30}]}"""),
        )
        assertEquals(30, m.lists.single().daysLeft)
        assertEquals(12, m.lists.single().tasks)
    }

    // @feature:tasks.delete
    @Test
    fun readsTheTrashsTasks() {
        val m = BinModel.parse(
            JSONObject(
                """{"screen":"trash","lists":[],"tasks":[{"id":"t1","title":"Call","list":"Home","daysLeft":29},""" +
                    """{"id":"t2","title":"","daysLeft":1}]}""",
            ),
        )
        assertEquals(listOf(BinTask("t1", "Call", "Home", 29), BinTask("t2", "", null, 1)), m.tasks)
    }

    @Test
    fun readsAnEmptyBin() {
        assertEquals(BinModel(emptyList()), BinModel.parse(JSONObject("""{"screen":"trash","lists":[]}""")))
    }
}
