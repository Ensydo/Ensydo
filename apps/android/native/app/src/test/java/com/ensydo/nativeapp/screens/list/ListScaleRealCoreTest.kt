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
    private class Times(val windowed: Double, val whole: Double)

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

    /** The fastest of the rounds of a task retitled, read and parsed (ms), with the list read by windows or whole. */
    private fun times(tasks: Int): Times {
        val key = listKey("l", ListLook())
        fun measure(windowed: Boolean): Double {
            val records = LinkedHashMap<String, JSONObject>()
            records["l"] = record("l", JSONObject().put("name", "Work").put("order", "a0"), type = "list")
            for (n in 0 until tasks) records["t$n"] = task(n)
            Core().use { core ->
                run(
                    core, records,
                    screens("start").put("now", 1797332400000L).put("zone", "Europe/Berlin").put("me", "u1").put("inboxName", "Inbox")
                        .put("language", JSONObject().put("language", "en").put("dayFirst", true)),
                )
                if (windowed) run(core, records, screens("window").put("key", JSONObject(key)).put("from", 0).put("to", 60))
                run(core, records, screens("show").put("key", JSONObject(key)))
                var model = ListModel.parse(JSONObject(core.screen(key)!!))
                assertEquals(windowed, model.windowed)
                assertEquals(tasks, model.parts.sumOf { it.rows.size })
                var best = Double.MAX_VALUE
                for (round in 1..ROUNDS) {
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
                return best
            }
        }
        return Times(measure(windowed = true), measure(windowed = false))
    }

    @Test
    fun aChangeToAListCostsTheSameAt2kAnd20kTasks() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", System.getProperty("jna.library.path") != null)
        times(500) // warms the JIT
        val small = times(2_000)
        val large = times(20_000)
        println(
            "list change, read by windows: %.2f ms at 2k, %.2f ms at 20k; read whole: %.2f ms, %.2f ms"
                .format(small.windowed, large.windowed, small.whole, large.whole),
        )
        assertTrue(
            "by windows: %.2f ms at 2,000 tasks, %.2f ms at 20,000".format(small.windowed, large.windowed),
            large.windowed <= 2 * small.windowed + 2.0,
        )
    }

    private companion object {
        const val ROUNDS = 15
    }
}
