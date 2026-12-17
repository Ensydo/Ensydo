package com.ensydo.nativeapp.screens.search

import com.ensydo.nativeapp.screens.RealCore
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The web reads tasks done more than 7 days ago only when something shows them, so its search
 * offers "Search older done tasks too". The native core reads every record at start, so Search
 * finds them from the first letter: no row to tap, nothing left out.
 */
@RunWith(RobolectricTestRunner::class)
class SearchOlderDoneRealCoreTest {
    // @feature:search.older-done
    @Test
    fun aTaskDoneLongAgoIsFoundWithoutAskingForIt() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val records = linkedMapOf(
            "l" to RealCore.record("l", JSONObject().put("name", "Home").put("order", "a0"), type = "list"),
            "old" to RealCore.record(
                "old",
                JSONObject().put("kind", "task").put("title", "Renew the passport").put("order", "b0")
                    .put("completedAt", "2024-03-01T09:00:00.000Z"),
            ),
            "new" to RealCore.record("new", JSONObject().put("kind", "task").put("title", "Renew the lease").put("order", "b1")),
        )
        RealCore(records).use { core ->
            core.start()
            val key = SearchViewModel.keyOf("renew")
            core.run(RealCore.screens("show").put("key", JSONObject(key)))
            val found = SearchModel.parse(JSONObject(core.screen(key)))
            assertEquals(listOf("Renew the lease", "Renew the passport"), found.tasks.map { it.task.title })
        }
    }
}
