package com.ensydo.nativeapp.screens.view

import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.screens.list.FilterPick
import com.ensydo.nativeapp.screens.list.ListFilter
import com.ensydo.nativeapp.screens.list.ListLook
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * A tag's view end to end on the real core (the Rust library on the JVM: `-PrustLib=crates/target/debug`
 * after `crates/dev/core-kotlin.sh`; skipped without it): the route's key, the core's model read by
 * windows, [ViewPageModel.parse].
 */
@RunWith(RobolectricTestRunner::class)
class ViewPageRealCoreTest {
    private fun task(id: String, title: String, vararg tags: String) = RealCore.record(
        id,
        JSONObject().put("kind", "task").put("title", title).put("order", "b$id").put("tags", JSONArray(tags.toList())),
    )

    // @feature:tags.view
    // @feature:tags.nested
    @Test
    fun openingATagShowsItsTasksAndThoseOfTheTagsInsideIt() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val records = linkedMapOf(
            "l" to RealCore.record("l", JSONObject().put("name", "Home").put("order", "a0"), type = "list"),
            "1" to task("1", "Send the invoice", "work"),
            "2" to task("2", "Prepare the standup", "work/meeting"),
            "3" to task("3", "Water the plants", "home"),
            "4" to task("4", "Read about workshops", "workshop"),
        )
        RealCore(records).use { core ->
            core.start()
            val key = requireNotNull(Route.Tag("work").coreKey)
            core.run(RealCore.screens("window").put("key", JSONObject(key)).put("from", 0).put("to", 60))
            core.run(RealCore.screens("show").put("key", JSONObject(key)))
            val model = ViewPageModel.parse(JSONObject(core.screen(key)))
            assertTrue(model.windowed)
            assertEquals("tag", model.kind)
            val titles = model.parts.flatMap { p -> p.rows.map { it.task.title } }
            assertEquals(setOf("Send the invoice", "Prepare the standup"), titles.toSet())
            assertEquals(2, titles.size)
            // The tag's colour, read by windows too: its automatic one, none picked.
            assertEquals(false, model.tagColor?.picked)
            assertTrue(model.tagColor?.color.orEmpty().isNotEmpty())
        }
    }

    // @feature:views.anytime
    // @feature:views.someday
    @Test
    fun anytimeShowsTheTasksNotPutOffAndSomedayThoseThatAre() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val records = linkedMapOf(
            "l" to RealCore.record("l", JSONObject().put("name", "Home").put("order", "a0"), type = "list"),
            "1" to task("1", "Send the invoice"),
            "2" to RealCore.record("2", JSONObject().put("kind", "task").put("title", "Learn the cello").put("order", "b2").put("someday", true)),
        )
        RealCore(records).use { core ->
            core.start()
            fun titles(kind: Route.ViewKind): List<String> {
                val key = Route.View(kind).coreKey
                core.run(RealCore.screens("window").put("key", JSONObject(key)).put("from", 0).put("to", 60))
                core.run(RealCore.screens("show").put("key", JSONObject(key)))
                val model = ViewPageModel.parse(JSONObject(core.screen(key)))
                assertEquals(kind.key, model.kind)
                return model.parts.flatMap { p -> p.rows.map { it.task.title } }
            }
            assertEquals(listOf("Send the invoice"), titles(Route.ViewKind.Anytime))
            assertEquals(listOf("Learn the cello"), titles(Route.ViewKind.Someday))
        }
    }

    // @feature:notes.list-description
    @Test
    fun aSavedFiltersPageCarriesItsDescription() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val rules = JSONObject().put("tags", JSONArray()).put("lists", JSONArray()).put("priorities", JSONArray()).put("status", "open")
        val records = linkedMapOf(
            "l" to RealCore.record("l", JSONObject().put("name", "Home").put("order", "a0"), type = "list"),
            "1" to task("1", "Send the invoice"),
            "f1" to RealCore.record(
                "f1",
                JSONObject().put("name", "Focus").put("order", "a0").put("rules", rules).put("description", "Only **now**"),
                type = "filter",
                space = "u1",
            ),
        )
        RealCore(records).use { core ->
            core.start()
            val key = Route.Filter("f1").coreKey
            core.run(RealCore.screens("window").put("key", JSONObject(key)).put("from", 0).put("to", 60))
            core.run(RealCore.screens("show").put("key", JSONObject(key)))
            val model = ViewPageModel.parse(JSONObject(core.screen(key)))
            assertTrue(model.windowed)
            assertEquals("f1", model.id)
            assertEquals("Focus", model.name)
            assertEquals("Only **now**", model.description)
            assertEquals(listOf("Send the invoice"), model.parts.flatMap { p -> p.rows.map { it.task.title } })
        }
    }

    // @feature:tags.filter
    @Test
    fun aViewOffersItsTagsAndShowsTheChosenOnesTasks() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val records = linkedMapOf(
            "l" to RealCore.record("l", JSONObject().put("name", "Home").put("order", "a0"), type = "list"),
            "1" to task("1", "Send the invoice", "work"),
            "2" to task("2", "Water the plants", "home"),
        )
        RealCore(records).use { core ->
            core.start()
            fun model(look: ListLook): ViewPageModel {
                val key = Route.View(Route.ViewKind.Anytime).keyOf(look)
                core.run(RealCore.screens("window").put("key", JSONObject(key)).put("from", 0).put("to", 60))
                core.run(RealCore.screens("show").put("key", JSONObject(key)))
                return ViewPageModel.parse(JSONObject(core.screen(key)))
            }
            fun titles(m: ViewPageModel) = m.parts.flatMap { p -> p.rows.map { it.task.title } }
            val all = model(ListLook())
            assertTrue(all.windowed)
            assertEquals(setOf("home", "work"), all.filters.tags.map { it.tag }.toSet())
            assertTrue(all.chips.any)
            val work = model(ListLook(filter = ListFilter(tags = mapOf("work" to FilterPick.In))))
            assertEquals(listOf("Send the invoice"), titles(work))
            // The other tags stay offered, and the bar with them when nothing is left to show.
            assertEquals(2, work.filters.tags.size)
            val both = model(ListLook(filter = ListFilter(tags = mapOf("work" to FilterPick.In, "home" to FilterPick.In))))
            assertTrue(both.empty)
            assertTrue(both.chips.any && both.filters.active)
        }
    }
}
