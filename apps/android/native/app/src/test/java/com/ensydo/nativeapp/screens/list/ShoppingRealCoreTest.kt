package com.ensydo.nativeapp.screens.list

import com.ensydo.nativeapp.screens.RealCore
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * What the real core says of a shopping list, as the app reads it (skipped without `-PrustLib`), whole and by windows. Turning it on writes,
 * which this core without a device's keys can't: crates/ensydo-core/tests/lists.rs has that.
 */
// @feature:lists.shopping
@RunWith(RobolectricTestRunner::class)
class ShoppingRealCoreTest {
    private fun item(id: String, title: String, section: String) =
        RealCore.record(id, JSONObject().put("kind", "task").put("title", title).put("section", section).put("order", "b$id"), space = "food")

    private fun group(id: String, group: String, order: String) =
        RealCore.record(id, JSONObject().put("group", group).put("order", order), type = "section", space = "food")

    @Test
    fun itsGroupsAreHeadingsAndTheEmptyOnesStayOut() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val on = JSONObject().put("on", true).put("round", 1)
        val records = linkedMapOf(
            "food" to RealCore.record("food", JSONObject().put("name", "Food").put("order", "a0").put("shopping", on), type = "list", space = "food"),
            "p" to group("p", "produce", "a1"),
            "b" to group("b", "bakery", "a2"),
            "d" to group("d", "dairy", "a3"),
            "1" to item("1", "2 l milk", "d"),
            "2" to item("2", "Bananen", "p"),
        )
        RealCore(records).use { core ->
            core.start()
            val key = listKey("food", ListLook())
            for (windowed in listOf(false, true)) {
                if (windowed) core.run(RealCore.screens("window").put("key", JSONObject(key)).put("from", 0).put("to", 60))
                core.run(RealCore.screens("show").put("key", JSONObject(key)))
                val m = ListModel.parse(JSONObject(core.screen(key)))
                assertTrue(m.shopping)
                val groups = m.parts.mapNotNull { p -> (p.head as? PartHead.Section)?.let { it.group to p.rows.map { r -> r.task.title } } }
                assertEquals(listOf("produce" to listOf("Bananen"), "dairy" to listOf("2 l milk")), groups)
            }
        }
    }
}
