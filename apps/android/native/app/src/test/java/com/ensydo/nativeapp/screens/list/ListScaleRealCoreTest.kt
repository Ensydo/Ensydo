package com.ensydo.nativeapp.screens.list

import com.ensydo.nativeapp.screens.RealCore
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * A change to a long list costs the app the same at 2,000 tasks as at 20,000 (iwSTm6K1), end to end
 * on the real core (the Rust library on the JVM: `-PrustLib=crates/target/debug` after
 * `crates/dev/core-kotlin.sh`; skipped without it): the core's step, the published model's copy
 * across UniFFI (`screen`), [ListModel.parse] and the comparison with the model before, as the
 * list's page does on each change. Read by windows, as the page reads it; the whole model's cost
 * is printed beside it.
 */
@RunWith(RobolectricTestRunner::class)
class ListScaleRealCoreTest {
    private fun task(n: Int, title: String = "Task $n", rev: Long = 1) =
        RealCore.record("t$n", JSONObject().put("kind", "task").put("title", title).put("order", "b%06d".format(n)), rev = rev)

    /** A list of [tasks] on a core of its own, read by windows or whole; [best] is the fastest change so far (ms). */
    private inner class Shown(private val tasks: Int, private val windowed: Boolean) : AutoCloseable {
        private val key = listKey("l", ListLook())
        private val records = LinkedHashMap<String, JSONObject>()
        private val core: RealCore
        private var model: ListModel
        private var round = 0
        var best = Double.MAX_VALUE
            private set

        init {
            records["l"] = RealCore.record("l", JSONObject().put("name", "Work").put("order", "a0"), type = "list")
            for (n in 0 until tasks) records["t$n"] = task(n)
            core = RealCore(records)
            core.start()
            if (windowed) core.run(RealCore.screens("window").put("key", JSONObject(key)).put("from", 0).put("to", 60))
            core.run(RealCore.screens("show").put("key", JSONObject(key)))
            model = ListModel.parse(JSONObject(core.screen(key)))
            assertEquals(windowed, model.windowed)
            assertEquals(tasks, model.parts.sumOf { it.rows.size })
        }

        /** Retitles a task, reads the list and parses it. */
        fun change() {
            round++
            // A task near the top, as one in view.
            records["t20"] = task(20, "Changed $round", rev = 1L + round)
            val t0 = core.worked()
            core.run(RealCore.screens("changed").put("ids", JSONArray().put("t20")))
            val next = ListModel.parse(JSONObject(core.screen(key)))
            val same = next == model
            val ms = (core.worked() - t0) / 1e6
            assertTrue("the change reached the model", !same)
            assertEquals("Changed $round", next.parts.first().rows[20].task.title)
            model = next
            best = minOf(best, ms)
        }

        override fun close() = core.close()
    }

    /**
     * The fastest change at 2,000 tasks and at 20,000 (ms). They take turns: one after the other, a
     * slow moment of the machine hit every round of one size and none of the other, and read as growth.
     */
    private fun times(windowed: Boolean, rounds: Int): Pair<Double, Double> =
        Shown(2_000, windowed).use { small ->
            Shown(20_000, windowed).use { large ->
                repeat(rounds) {
                    small.change()
                    large.change()
                }
                small.best to large.best
            }
        }

    @Test
    fun aChangeToAListCostsTheSameAt2kAnd20kTasks() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val (small, large) = times(windowed = true, ROUNDS)
        val (smallWhole, largeWhole) = times(windowed = false, WHOLE_ROUNDS)
        println(
            "list change, read by windows: %.2f ms at 2k, %.2f ms at 20k; read whole: %.2f ms, %.2f ms"
                .format(small, large, smallWhole, largeWhole),
        )
        assertTrue(
            "by windows: %.2f ms at 2,000 tasks, %.2f ms at 20,000".format(small, large),
            large <= 2 * small + 2.0,
        )
    }

    private companion object {
        const val ROUNDS = 60

        /** Only printed, and slow. */
        const val WHOLE_ROUNDS = 5
    }
}
