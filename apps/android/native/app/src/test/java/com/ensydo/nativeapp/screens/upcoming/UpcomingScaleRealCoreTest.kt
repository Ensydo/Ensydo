package com.ensydo.nativeapp.screens.upcoming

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
 * A change to Upcoming costs the app the same with 20,000 tasks coming up as with 2,000, end to
 * end on the real core (the Rust library on the JVM: `-PrustLib=crates/target/debug` after
 * `crates/dev/core-kotlin.sh`; skipped without it): the core's step, the published model's copy
 * across UniFFI, [UpcomingModel.parse] and the comparison with the model before, as the page does
 * on each change. Read by windows, as the page reads it.
 */
@RunWith(RobolectricTestRunner::class)
class UpcomingScaleRealCoreTest {
    /**
     * Task [n], in one of [LISTS] lists (an account grows by its lists, as the core's
     * `screens_scale.rs` has it): one in four starts on one of the coming 10 days (some later
     * than the week), the others have no date.
     */
    private fun task(n: Int, title: String = "Task $n", rev: Long = 1) = RealCore.record(
        "t$n",
        JSONObject().put("kind", "task").put("title", title).put("order", "b%06d".format(n)).put(
            "start",
            if (n % 4 == 0) JSONObject().put("date", "2026-12-%02d".format(16 + n / 4 % 10)).put("time", JSONObject.NULL) else JSONObject.NULL,
        ),
        rev = rev,
        space = "l${n % LISTS}",
    )

    /** Upcoming shown over [tasks] tasks, and the fastest of the changes made to it (ms). */
    private inner class Shown(tasks: Int) : AutoCloseable {
        private val key = """{"screen":"upcoming"}"""
        private val records = LinkedHashMap<String, JSONObject>()
        private val core: RealCore
        private var model: UpcomingModel
        private var round = 0

        var best = Double.MAX_VALUE
            private set

        init {
            for (l in 0 until LISTS) records["l$l"] = RealCore.record("l$l", JSONObject().put("name", "List $l").put("order", "a%02d".format(l)), type = "list", space = "l$l")
            for (n in 0 until tasks) records["t$n"] = task(n)
            core = RealCore(records)
            core.start()
            core.run(RealCore.screens("window").put("key", JSONObject(key)).put("from", 0).put("to", 60))
            core.run(RealCore.screens("show").put("key", JSONObject(key)))
            model = UpcomingModel.parse(JSONObject(core.screen(key)))
            assertTrue(model.windowed)
            assertEquals(tasks / 4, model.parts.sumOf { it.rows.size })
        }

        /** Tomorrow's first task, the one on top, is retitled, read and parsed. */
        fun change() {
            round++
            records["t0"] = task(0, "Changed $round", rev = 1L + round)
            val t0 = core.worked()
            core.run(RealCore.screens("changed").put("ids", JSONArray().put("t0")))
            val next = UpcomingModel.parse(JSONObject(core.screen(key)))
            val same = next == model
            val ms = (core.worked() - t0) / 1e6
            assertTrue("the change reached the model", !same)
            assertEquals("Changed $round", next.parts.first().rows[0].task.title)
            model = next
            best = minOf(best, ms)
        }

        override fun close() = core.close()
    }

    /** The fastest change at 2,000 tasks and at 20,000 (ms); they take turns, as in ListScaleRealCoreTest. */
    private fun times(): Pair<Double, Double> =
        Shown(2_000).use { small ->
            Shown(20_000).use { large ->
                repeat(ROUNDS) {
                    small.change()
                    large.change()
                }
                small.best to large.best
            }
        }

    // @feature:views.upcoming
    @Test
    fun aChangeToUpcomingCostsTheSameAt2kAnd20kTasks() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        Shown(500).use { warm -> repeat(ROUNDS) { warm.change() } } // warms the JIT
        val (small, large) = times()
        println("Upcoming change, read by windows: %.2f ms at 2k, %.2f ms at 20k".format(small, large))
        assertTrue("%.2f ms at 2,000 tasks, %.2f ms at 20,000".format(small, large), large <= 2 * small + 2.0)
    }

    private companion object {
        const val ROUNDS = 15
        const val LISTS = 40
    }
}
