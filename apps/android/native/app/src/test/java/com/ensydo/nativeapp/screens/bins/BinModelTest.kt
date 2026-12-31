package com.ensydo.nativeapp.screens.bins

import com.ensydo.nativeapp.ui.ListGlyph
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
                BinList("l2", "", ListGlyph.Named("nope"), null, 0, null),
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

    // @feature:share.look-only
    @Test
    fun readsWhichListsAreOnlyToLookAt() {
        val m = BinModel.parse(
            JSONObject(
                """{"screen":"archive","lists":[{"id":"l1","name":"A","icon":{"kind":"lucide","name":"list"},"color":null,"tasks":0,"lookOnly":true},""" +
                    """{"id":"l2","name":"B","icon":{"kind":"lucide","name":"list"},"color":null,"tasks":0}]}""",
            ),
        )
        assertEquals(listOf(true, false), m.lists.map { it.lookOnly })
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

    // @feature:history.trash
    @Test
    fun readsWhoMayDeleteForGoodAndHowLongThingsStay() {
        val m = BinModel.parse(
            JSONObject(
                """{"screen":"trash","lists":[{"id":"l1","name":"A","icon":{"kind":"lucide","name":"list"},"color":null,"tasks":0,"daysLeft":3,"owned":true},""" +
                    """{"id":"l2","name":"B","icon":{"kind":"lucide","name":"list"},"color":null,"tasks":0,"daysLeft":3}],""" +
                    """"tasks":[{"id":"t1","title":"Call","daysLeft":29,"canPurge":true},{"id":"t2","title":"","daysLeft":1}],"keepDays":30,"emptyTasks":["t1"],"emptyLists":["l1"]}""",
            ),
        )
        assertEquals(listOf(true, false), m.lists.map { it.owned })
        assertEquals(listOf(true, false), m.tasks.map { it.canPurge })
        assertEquals(30, m.keepDays)
        assertEquals(listOf("t1") to listOf("l1"), m.emptyTasks to m.emptyLists)
    }

    @Test
    fun readsAnEmptyBin() {
        assertEquals(BinModel(emptyList()), BinModel.parse(JSONObject("""{"screen":"trash","lists":[]}""")))
    }
}
