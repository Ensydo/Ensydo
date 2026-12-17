package com.ensydo.nativeapp.screens.search

import com.ensydo.nativeapp.screens.RealCore
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Typing in Search on the real core (the Rust library on the JVM: `-PrustLib=crates/target/debug`
 * after `crates/dev/core-kotlin.sh`; skipped without it), at 2,000 and 20,000 tasks: each letter
 * is a new text, so a new screen shown, its model copied across UniFFI and parsed, and the last
 * text's screen hidden, as [SearchViewModel] does. All of it off the main thread; this is what a
 * letter costs before its results can be drawn.
 */
@RunWith(RobolectricTestRunner::class)
class SearchScaleRealCoreTest {
    /** Task [n] in one of [LISTS] lists; one in ten is about water, some of them in its notes. */
    private fun task(n: Int): JSONObject {
        val fields = JSONObject().put("kind", "task").put("order", "b%06d".format(n))
        when {
            n % 20 == 0 -> fields.put("title", "Water the plants $n")
            n % 20 == 10 -> fields.put("title", "Garden $n").put("body", "Bring water and the hose")
            else -> fields.put("title", "Task $n")
        }
        return RealCore.record("t$n", fields, space = "l${n % LISTS}")
    }

    private fun key(q: String) = SearchViewModel.keyOf(q)

    /** The slowest letter of typing [WORD], the fastest of the rounds (ms). */
    private fun time(tasks: Int): Double {
        val records = LinkedHashMap<String, JSONObject>()
        for (l in 0 until LISTS) records["l$l"] = RealCore.record("l$l", JSONObject().put("name", "List $l").put("order", "a%02d".format(l)), type = "list", space = "l$l")
        for (n in 0 until tasks) records["t$n"] = task(n)
        RealCore(records).use { core ->
            core.start()
            core.run(RealCore.screens("show").put("key", JSONObject(key(""))))
            assertTrue(SearchModel.parse(JSONObject(core.screen(key("")))).recent)
            var best = Double.MAX_VALUE
            repeat(ROUNDS) {
                var shown = ""
                var slowest = 0.0
                var last: SearchModel? = null
                for (i in 1..WORD.length) {
                    val q = WORD.take(i)
                    val t0 = System.nanoTime()
                    core.run(RealCore.screens("show").put("key", JSONObject(key(q))))
                    last = SearchModel.parse(JSONObject(core.screen(key(q))))
                    core.run(RealCore.screens("hide").put("key", JSONObject(key(shown))))
                    slowest = maxOf(slowest, (System.nanoTime() - t0) / 1e6)
                    shown = q
                }
                // Back to nothing typed, for the next round.
                core.run(RealCore.screens("show").put("key", JSONObject(key(""))))
                core.run(RealCore.screens("hide").put("key", JSONObject(key(shown))))
                val found = requireNotNull(last)
                assertEquals(WORD, found.query)
                assertEquals(50, found.tasks.size)
                // The title's word is marked; a task found in its notes says where.
                assertTrue(found.tasks.any { it.marks.isNotEmpty() })
                if (tasks <= 50 * 10) assertTrue(found.tasks.any { it.context?.source == Source.Body })
                best = minOf(best, slowest)
            }
            return best
        }
    }

    // @feature:search.search
    @Test
    fun aLetterTypedCostsLittleAt2kAnd20kTasks() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        time(500) // warms the JIT
        val small = time(2_000)
        val large = time(20_000)
        println("Search, a letter typed: %.2f ms at 2k, %.2f ms at 20k".format(small, large))
        // The core searches every task for a new text, so a letter grows with the tasks; what
        // must not is the app's part (one model of at most 50 tasks, parsed once).
        assertTrue("%.2f ms at 2,000 tasks, %.2f ms at 20,000".format(small, large), large <= 12 * small + 5.0)
    }

    private companion object {
        const val ROUNDS = 5
        const val LISTS = 40
        const val WORD = "water"
    }
}
