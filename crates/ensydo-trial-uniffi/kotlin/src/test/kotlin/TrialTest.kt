// The core-pattern trial's native shell (crates/docs/adr-001-core-pattern.md): both Rust cores
// of crates/ensydo-trial through their UniFFI bindings, driven from Kotlin on the JVM, with an
// in-memory store standing in for SQLite. The same scenarios as packages/core/src/rust-trial.test.ts.

import org.json.JSONArray
import org.json.JSONObject
import uniffi.ensydo_trial_uniffi.CoreException
import uniffi.ensydo_trial_uniffi.CruxCore
import uniffi.ensydo_trial_uniffi.OwnCore
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

/** What both generated classes offer. */
private class Core(
    val update: (String) -> String,
    val resolve: (UInt, String) -> String,
    val view: () -> String,
)

private fun cores(): List<Pair<String, Core>> {
    val own = OwnCore()
    val crux = CruxCore()
    return listOf(
        "own" to Core(own::update, own::resolve, own::view),
        "crux" to Core(crux::update, crux::resolve, crux::view),
    )
}

/** The shell's half of the storage boundary, over a map; a SQLite shell does the same in SQL. */
private class Store(records: List<JSONObject>) {
    val rows = records.associateBy { it.getString("id") }.toMutableMap()
    /** Bump the rev of what's written next, this many times (another writer in between). */
    var meddle = 0

    fun answer(op: JSONObject): JSONObject = when (op.getString("op")) {
        "bySpace" -> JSONObject().put("output", "records")
            .put("records", JSONArray(rows.values.filter { it.getString("spaceId") == op.getString("spaceId") }))
        "getMany" -> JSONObject().put("output", "many")
            .put("records", JSONArray(op.getJSONArray("ids").map { rows[it as String] ?: JSONObject.NULL }))
        "putIfRev" -> {
            val put = op.getJSONArray("rows").map { it as JSONObject }
            if (meddle > 0) {
                meddle--
                put.forEach { r -> rows[r.getJSONObject("record").getString("id")]?.let { it.put("rev", it.getLong("rev") + 1) } }
            }
            // One transaction: check every row, write all or none.
            val conflicts = put.filter { r ->
                (rows[r.getJSONObject("record").getString("id")]?.getLong("rev") ?: 0L) != r.getLong("baseRev")
            }.map { it.getJSONObject("record").getString("id") }
            if (conflicts.isEmpty()) put.forEach { r -> r.getJSONObject("record").let { rows[it.getString("id")] = it } }
            JSONObject().put("output", "put").put("conflicts", JSONArray(conflicts))
        }
        else -> JSONObject().put("output", "failed").put("message", "unknown op")
    }

    /** Sends an event and answers every storage request until none is left; returns the effects. */
    fun run(core: Core, event: JSONObject): List<String> {
        val log = mutableListOf<String>()
        var queue = JSONArray(core.update(event.toString())).map { it as JSONObject }
        while (queue.isNotEmpty()) {
            val next = mutableListOf<JSONObject>()
            for (req in queue) {
                val effect = req.getJSONObject("effect")
                log += listOfNotNull(effect.getString("effect"), effect.optString("op").ifEmpty { null }).joinToString(":")
                if (!req.isNull("id") && effect.getString("effect") == "storage") {
                    val out = answer(effect)
                    next += JSONArray(core.resolve(req.getInt("id").toUInt(), out.toString())).map { it as JSONObject }
                }
            }
            queue = next
        }
        return log
    }
}

private fun item(id: String, title: String, order: String, rev: Long = 1) = JSONObject()
    .put("id", id).put("spaceId", "s1").put("keyId", "k1")
    .put("payload", JSONObject().put("type", "item").put("schema", 4).put("t", "0000000070000dev1")
        .put("fields", JSONObject().put("title", title).put("order", order)))
    .put("seq", 3).put("dirty", false).put("rev", rev)
    .put("synced", JSONObject.NULL).put("pending", JSONObject.NULL)

private fun complete(id: String) =
    JSONObject().put("event", "complete").put("id", id).put("now", "2026-12-13T10:00:00.000Z").put("stamp", "00000000c0000dev1")

class TrialTest {
    @Test
    fun listsASpaceCompletesATaskAndAsksForAPush() {
        for ((name, core) in cores()) {
            val store = Store(listOf(item("b", "Second", "a1"), item("a", "First", "a0")))
            assertEquals(listOf("render", "storage:bySpace", "render"), store.run(core, JSONObject().put("event", "open").put("spaceId", "s1")), name)
            val titles = JSONObject(core.view()).getJSONArray("items").map { (it as JSONObject).getString("title") }
            assertEquals(listOf("First", "Second"), titles, name)

            assertEquals(listOf("storage:getMany", "storage:putIfRev", "render", "sync:pushSoon"), store.run(core, complete("b")), name)
            val b = store.rows.getValue("b")
            assertEquals(2L, b.getLong("rev"), name)
            assertTrue(b.getBoolean("dirty"), name)
            assertEquals("2026-12-13T10:00:00.000Z", b.getJSONObject("payload").getJSONObject("fields").getString("completedAt"), name)
            assertTrue(JSONObject(core.view()).getJSONArray("items").getJSONObject(1).getBoolean("done"), name)
        }
    }

    @Test
    fun readsAgainWhenAnotherWriterMovedTheRev() {
        for ((name, core) in cores()) {
            val store = Store(listOf(item("a", "First", "a0")))
            store.meddle = 1
            val log = store.run(core, complete("a"))
            assertEquals(2, log.count { it == "storage:getMany" }, name)
            assertEquals(3L, store.rows.getValue("a").getLong("rev"), name)
            assertEquals("sync:pushSoon", log.last(), name)
        }
    }

    @Test
    fun aRefusedAnswerIsAKotlinException() {
        for ((name, core) in cores()) {
            val e = assertFailsWith<CoreException>(name) { core.resolve(99u, """{"output":"put","conflicts":[]}""") }
            assertTrue(e.message!!.contains("no open request"), name)
            assertFailsWith<CoreException>(name) { core.update("""{"event":"nope"}""") }
        }
    }
}
