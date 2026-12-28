package com.ensydo.nativeapp.screens.list

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import uniffi.ensydo_core_uniffi.Core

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
    private fun record(id: String, fields: JSONObject, type: String = "item", rev: Long = 1) = JSONObject()
        .put("id", id).put("spaceId", "l").put("keyId", "l:1")
        .put("payload", JSONObject().put("type", type).put("schema", 4).put("t", "0000000070000dev1").put("fields", fields))
        .put("seq", 1).put("dirty", false).put("rev", rev).put("synced", JSONObject.NULL).put("pending", JSONObject.NULL)

    private fun task(n: Int, title: String = "Task $n", rev: Long = 1) =
        record("t$n", JSONObject().put("kind", "task").put("title", title).put("order", "b%06d".format(n)), rev = rev)

    /** Sends [event] and answers the storage requests that follow until none is left. */
    private fun run(core: Core, records: Map<String, JSONObject>, event: JSONObject) {
        var queue = JSONArray(core.update(event.toString(), ByteArray(0)).json)
        while (queue.length() > 0) {
            val next = JSONArray()
            for (i in 0 until queue.length()) {
                val req = queue.getJSONObject(i)
                if (req.isNull("id")) continue
                val effect = req.getJSONObject("effect")
                val answer = when (if (effect.getString("effect") == "storage") effect.getString("op") else "") {
                    "getMeta" -> JSONObject().put("answer", "meta").put("value", JSONObject.NULL)
                    "all" -> JSONObject().put("answer", "records").put("records", JSONArray(records.values))
                    "getMany" -> JSONObject().put("answer", "many")
                        .put("records", JSONArray(effect.getJSONArray("ids").let { ids -> (0 until ids.length()).map { records[ids.getString(it)] ?: JSONObject.NULL } }))
                    else -> JSONObject().put("answer", "failed").put("message", "not here")
                }
                val more = JSONArray(core.resolve(req.getInt("id").toUInt(), answer.toString(), ByteArray(0)).json)
                for (j in 0 until more.length()) next.put(more.get(j))
            }
            queue = next
        }
    }

    private fun screens(event: String) = JSONObject().put("feature", "screens").put("event", event)

    /** A list of [tasks] on a core of its own, read by windows or whole; [best] is the fastest change so far (ms). */
    private inner class Shown(private val tasks: Int, private val windowed: Boolean) : AutoCloseable {
        private val key = listKey("l", ListLook())
        private val records = LinkedHashMap<String, JSONObject>()
        private val core = Core()
        private var model: ListModel
        private var round = 0
        var best = Double.MAX_VALUE
            private set

        init {
            records["l"] = record("l", JSONObject().put("name", "Work").put("order", "a0"), type = "list")
            for (n in 0 until tasks) records["t$n"] = task(n)
            run(
                core, records,
                screens("start").put("now", 1797332400000L).put("zone", "Europe/Berlin").put("me", "u1").put("inboxName", "Inbox")
                    .put("language", JSONObject().put("language", "en").put("dayFirst", true)),
            )
            if (windowed) run(core, records, screens("window").put("key", JSONObject(key)).put("from", 0).put("to", 60))
            run(core, records, screens("show").put("key", JSONObject(key)))
            model = ListModel.parse(JSONObject(core.screen(key)!!))
            assertEquals(windowed, model.windowed)
            assertEquals(tasks, model.parts.sumOf { it.rows.size })
        }

        /** Retitles a task, reads the list and parses it. */
        fun change() {
            round++
            // A task near the top, as one in view.
            records["t20"] = task(20, "Changed $round", rev = 1L + round)
            val t0 = System.nanoTime()
            run(core, records, screens("changed").put("ids", JSONArray().put("t20")))
            val next = ListModel.parse(JSONObject(core.screen(key)!!))
            val same = next == model
            val ms = (System.nanoTime() - t0) / 1e6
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
        assumeTrue("the Rust core is on the JVM only with -PrustLib", System.getProperty("jna.library.path") != null)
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
