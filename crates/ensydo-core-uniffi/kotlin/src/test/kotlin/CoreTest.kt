// The Rust core's native shell (crates/docs/core-pattern.md): ensydo-core through its UniFFI
// binding, driven from Kotlin on the JVM, with an in-memory store standing in for SQLite. It tests
// the binding and the shell's half of the boundary (JSON plus one byte buffer, the storage ops);
// the core's logic is tested in Rust (crates/ensydo-core/tests).

import org.json.JSONArray
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.Core
import uniffi.ensydo_core_uniffi.CoreException
import uniffi.ensydo_core_uniffi.Message
import uniffi.ensydo_core_uniffi.compute
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

/** The background dispatcher of the driver contract: `compute` never runs on the main thread nor the core's. */
private val background = Executors.newFixedThreadPool(2)

/** The byte fields: revived by name, never by shape. */
private val byteFields = setOf("ciphertext")

/** Decrypted content: never revived, whatever its keys (a payload may hold `ciphertext` or `\$bytes`). */
private val plaintext = setOf("payload", "synced")

/** A value as JSON plus one buffer: each byte field (a ByteArray) becomes {"$bytes":[offset,length]}. */
internal fun toParts(value: JSONObject): Pair<String, ByteArray> {
    val out = ByteArrayOutputStream()
    fun walk(v: Any?): Any? = when (v) {
        is JSONObject -> JSONObject().also { o ->
            for (k in v.keys()) {
                val x = v.get(k)
                o.put(k, if (k in byteFields && x is ByteArray) {
                    JSONObject().put("\$bytes", JSONArray(listOf(out.size(), x.size))).also { out.write(x) }
                } else walk(x))
            }
        }
        is JSONArray -> JSONArray(v.map { walk(it) })
        else -> v
    }
    val json = walk(value).toString()
    return json to out.toByteArray()
}

/** The other way: markers in byte fields outside decrypted content become ByteArrays. */
internal fun fromParts(json: String, bytes: ByteArray): Any {
    fun walk(v: Any?): Any? = when (v) {
        is JSONObject -> {
            for (k in v.keys().asSequence().toList()) {
                val x = v.get(k)
                if (k in plaintext) continue
                if (k in byteFields && x is JSONObject && x.has("\$bytes")) {
                    val at = x.getJSONArray("\$bytes")
                    val offset = at.getInt(0)
                    v.put(k, bytes.copyOfRange(offset, offset + at.getInt(1)))
                } else walk(x)
            }
            v
        }
        is JSONArray -> { for (i in 0 until v.length()) v.put(i, walk(v.get(i))); v }
        else -> v
    }
    return walk(if (json.trimStart().startsWith("[")) JSONArray(json) else JSONObject(json))!!
}

internal fun requests(m: Message): List<JSONObject> = (fromParts(m.json, m.bytes) as JSONArray).map { it as JSONObject }

/** The shell's half of the storage boundary, over a map; a SQLite shell does the same in SQL. */
private class Store(records: List<JSONObject>) {
    val rows = records.associateBy { it.getString("id") }.toMutableMap()
    /** Bump the rev before the next writes, this many times (another writer in between). */
    var meddle = 0

    fun answer(op: JSONObject): JSONObject = when (op.getString("op")) {
        "bySpace" -> JSONObject().put("answer", "records")
            .put("records", JSONArray(rows.values.filter { it.getString("spaceId") == op.getString("spaceId") }))
        "all" -> JSONObject().put("answer", "records").put("records", JSONArray(rows.values))
        // Nothing kept (the screens' models of the last run).
        "getMeta" -> JSONObject().put("answer", "meta").put("value", JSONObject.NULL)
        "getMany" -> JSONObject().put("answer", "many")
            .put("records", JSONArray(op.getJSONArray("ids").map { rows[it as String] ?: JSONObject.NULL }))
        "putIfUnchanged" -> {
            val put = op.getJSONArray("rows").map { it as JSONObject }
            if (meddle > 0) {
                meddle--
                put.forEach { r -> rows[r.getJSONObject("record").getString("id")]?.let { it.put("rev", it.getLong("rev") + 1) } }
            }
            // One transaction: check every row, write all or none.
            val conflicts = put.filter { r ->
                val cur = rows[r.getJSONObject("record").getString("id")]
                val pending = cur?.optJSONObject("pending")?.getLong("seq")
                (cur?.getLong("rev") ?: 0L) != r.getLong("baseRev") || (cur?.getLong("seq") ?: 0L) != r.getLong("baseSeq") ||
                    pending != (if (r.has("basePendingSeq")) r.getLong("basePendingSeq") else null)
            }.map { it.getJSONObject("record").getString("id") }
            if (conflicts.isEmpty()) put.forEach { r -> r.getJSONObject("record").let { rows[it.getString("id")] = it } }
            JSONObject().put("answer", "put").put("conflicts", JSONArray(conflicts))
        }
        else -> JSONObject().put("answer", "failed").put("message", "unknown op")
    }

    /** The driver loop: sends an event, answers every request with an id until none is left. */
    fun run(core: Core, event: JSONObject): List<String> {
        val log = mutableListOf<String>()
        var queue = toParts(event).let { (j, b) -> requests(core.update(j, b)) }
        while (queue.isNotEmpty()) {
            val next = mutableListOf<JSONObject>()
            for (req in queue) {
                val effect = req.getJSONObject("effect")
                log += listOfNotNull(effect.getString("effect"), effect.optString("op").ifEmpty { null }).joinToString(":")
                if (!req.isNull("id") && effect.getString("effect") == "storage") {
                    val (j, b) = toParts(answer(effect))
                    next += requests(core.resolve(req.getInt("id").toUInt(), j, b))
                } else if (!req.isNull("id") && effect.getString("effect") == "compute") {
                    // Argon2 off the core's thread; its answer goes back through `resolve`.
                    val (j, b) = toParts(effect)
                    val answer = background.submit<Message> { compute(j, b) }.get()
                    next += requests(core.resolve(req.getInt("id").toUInt(), answer.json, answer.bytes))
                }
            }
            queue = next
        }
        return log
    }
}

private val ciphertext = byteArrayOf(0, 1, 2, -2, -1)

private fun item(id: String, title: String, order: String, rev: Long = 1) = JSONObject()
    .put("id", id).put("spaceId", "s1").put("keyId", "s1:1")
    .put("payload", JSONObject().put("type", "item").put("schema", 4).put("t", "0000000070000dev1")
        .put("fields", JSONObject().put("title", title).put("order", order)))
    .put("seq", 3).put("dirty", false).put("rev", rev)
    .put("synced", JSONObject.NULL).put("pending", JSONObject.NULL)

private val open = JSONObject().put("feature", "list").put("event", "open").put("spaceId", "s1")

private fun complete(id: String) = JSONObject().put("feature", "complete").put("event", "complete")
    .put("id", id).put("now", "2026-12-13T10:00:00.000Z").put("stamp", "0000000080000dev1")

private val startScreens = JSONObject().put("feature", "screens").put("event", "start")
    // 2026-12-15 23:30 in New York: already the 16th in Berlin.
    .put("now", 1797395400000L).put("zone", "America/New_York").put("me", "u1").put("inboxName", "Inbox")
    .put("language", JSONObject().put("language", "en").put("dayFirst", false))

private fun dated(id: String, title: String, date: String) = item(id, title, "a0").also {
    it.getJSONObject("payload").getJSONObject("fields").put("start", JSONObject().put("date", date).put("time", JSONObject.NULL))
}

private val listRecord = item("s1", "", "").put("payload", JSONObject().put("type", "list").put("schema", 4)
    .put("t", "0000000070000dev1").put("fields", JSONObject().put("name", "Work").put("order", "a0")))

class CoreTest {
    @Test
    fun showsTodayInTheZoneItWasGivenAndReadsQuickAdd() {
        val core = Core()
        val store = Store(listOf(listRecord, dated("a", "Today's", "2026-12-15"), dated("b", "Tomorrow's", "2026-12-16")))
        assertEquals(listOf("storage:getMeta", "storage:all"), store.run(core, startScreens))
        val today = JSONObject().put("screen", "today")
        assertEquals(null, core.screen(today.toString()))
        assertEquals(listOf("screens"), store.run(core, JSONObject().put("feature", "screens").put("event", "show").put("key", today)))
        val model = JSONObject(core.screen(today.toString())!!)
        assertEquals("today", model.getString("screen"))
        assertEquals("2026-12-15", model.getString("today"))
        val ids = model.getJSONArray("groups").flatMap { g -> (g as JSONObject).getJSONArray("rows").map { (it as JSONObject).getString("id") } }
        assertEquals(listOf("a"), ids)

        val preview = JSONObject(core.quickAdd("""{"text":"Call Bo tomorrow #work","ignored":[],"now":1797395400000,"note":false}"""))
        assertEquals("2026-12-16", preview.getJSONObject("start").getString("date"))
        assertEquals(listOf("work"), preview.getJSONArray("tags").map { it as String })
        assertFailsWith<CoreException.Decode> { core.screen("""{"screen":"nope"}""") }
    }

    @Test
    fun opensAListCompletesATaskKeepingItsBytesAndAsksForAPush() {
        val core = Core()
        val a = item("a", "First", "a0").put("pending", JSONObject()
            .put("space_id", "s1").put("id", "a").put("key_id", "s1:1").put("seq", 4).put("ciphertext", ciphertext))
        val store = Store(listOf(item("b", "Second", "a1"), a))
        assertEquals(listOf("storage:bySpace", "render", "render"), store.run(core, open))
        val titles = JSONObject(core.view()).getJSONArray("items").map { (it as JSONObject).getString("title") }
        assertEquals(listOf("First", "Second"), titles)

        assertEquals(listOf("storage:getMany", "storage:putIfUnchanged", "sync:pushSoon", "render"), store.run(core, complete("a")))
        val stored = store.rows.getValue("a")
        assertEquals(2L, stored.getLong("rev"))
        assertTrue(stored.getBoolean("dirty"))
        assertEquals("2026-12-13T10:00:00.000Z", stored.getJSONObject("payload").getJSONObject("fields").getString("completedAt"))
        assertContentEquals(ciphertext, stored.getJSONObject("pending").get("ciphertext") as ByteArray)
        assertTrue(JSONObject(core.view()).getJSONArray("items").getJSONObject(0).getBoolean("done"))
    }

    @Test
    fun readsAgainWhenAnotherWriterMovedTheRev() {
        val core = Core()
        val store = Store(listOf(item("a", "First", "a0")))
        store.meddle = 1
        val log = store.run(core, complete("a"))
        assertEquals(2, log.count { it == "storage:getMany" })
        assertEquals(3L, store.rows.getValue("a").getLong("rev"))
        assertEquals("render", log.last())
    }

    @Test
    fun derivesLoginKeysOffTheCoresThreadAndRefusesOtherEffects() {
        // What an account flow asks (cheap Argon2 parameters, so the test stays fast); the shell
        // runs it on a background thread, never on the core's or the UI's.
        val effect = JSONObject("""{"effect":"compute","op":"loginKeys","email":"a@b","password":"x",
            "params":{"kdf":{"alg":"argon2id13","opslimit":1,"memlimit":8192},"labels":2},
            "fresh":false}""")
        val (j, b) = toParts(effect)
        val answer = JSONObject(background.submit<Message> { compute(j, b) }.get().json)
        assertEquals("computed", answer.getString("answer"))
        assertFailsWith<CoreException.Decode> { compute("""{"effect":"sync","op":"pushSoon"}""", ByteArray(0)) }
    }

    @Test
    fun badInputIsATypedKotlinExceptionAndTheCoreStaysUsable() {
        val core = Core()
        val unknown = assertFailsWith<CoreException.UnknownRequest> { core.resolve(99u, """{"answer":"put","conflicts":[]}""", ByteArray(0)) }
        assertEquals(99u, unknown.id)
        assertFailsWith<CoreException.Decode> { core.update("""{"feature":"nope"}""", ByteArray(0)) }
        toParts(complete("a")).let { (j, b) -> core.update(j, b) }
        val outside = """{"answer":"many","records":[{"id":"a","spaceId":"s1","keyId":"k","payload":null,"seq":0,"dirty":false,"rev":1,"synced":null,"pending":{"space_id":"s1","id":"a","key_id":"k","seq":1,"ciphertext":{"${'$'}bytes":[3,9]}}}]}"""
        val err = assertFailsWith<CoreException.Decode> { core.resolve(1u, outside, ByteArray(4)) }
        assertTrue(err.reason.contains("outside a buffer of 4"), err.reason)
        // A decode error leaves the request open: answered again with `failed`, the flow ends.
        core.resolve(1u, """{"answer":"failed","message":"bad answer"}""", ByteArray(0))
        assertEquals("bad answer", JSONObject(core.view()).getJSONObject("error").getString("message"))
        assertFailsWith<CoreException.UnknownRequest> { core.resolve(1u, """{"answer":"failed","message":"again"}""", ByteArray(0)) }
    }
}
