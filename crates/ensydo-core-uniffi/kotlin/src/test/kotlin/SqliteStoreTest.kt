// The native storage shell (ensydo-store-sqlite) through its UniFFI binding: the core's storage
// requests handed to SqliteStore as they came, its answers back to the core. The store's own
// cases are tested in Rust (crates/ensydo-store-sqlite/tests); this tests the binding and the
// driver loop a native shell runs.

import org.json.JSONArray
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.Core
import uniffi.ensydo_core_uniffi.SqliteStore
import uniffi.ensydo_core_uniffi.StoreException
import java.nio.file.Files
import java.security.SecureRandom
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

/** One storage request through the native store: its effect in, its answer out. */
private fun SqliteStore.carry(effect: JSONObject): JSONObject =
    toParts(effect).let { (j, b) -> answer(j, b) }.let { fromParts(it.json, it.bytes) as JSONObject }

/** The driver loop: sends an event, hands every storage request to the store until none is left. */
private fun SqliteStore.run(core: Core, event: JSONObject): List<String> {
    val log = mutableListOf<String>()
    var queue = toParts(event).let { (j, b) -> requests(core.update(j, b)) }
    while (queue.isNotEmpty()) {
        val next = mutableListOf<JSONObject>()
        for (req in queue) {
            val effect = req.getJSONObject("effect")
            log += listOfNotNull(effect.getString("effect"), effect.optString("op").ifEmpty { null }).joinToString(":")
            if (req.isNull("id")) continue
            // Only the store's requests come up in these flows; anything else would stay open.
            assertEquals("storage", effect.getString("effect"), "unexpected request $req")
            val (j, b) = toParts(carry(effect))
            next += requests(core.resolve(req.getInt("id").toUInt(), j, b))
        }
        queue = next
    }
    return log
}

/**
 * The driver loop as the app runs it: each storage request carried out by the store
 * (`carryOut`, on its own thread in the app) and resolved without JSON (`resolveStored`).
 */
private fun SqliteStore.runStored(core: Core, event: JSONObject): List<String> {
    val log = mutableListOf<String>()
    var queue = toParts(event).let { (j, b) -> requests(core.update(j, b)) }
    while (queue.isNotEmpty()) {
        val next = mutableListOf<JSONObject>()
        for (req in queue) {
            val effect = req.getJSONObject("effect")
            log += listOfNotNull(effect.getString("effect"), effect.optString("op").ifEmpty { null }).joinToString(":")
            if (req.isNull("id")) continue
            val (j, b) = toParts(effect)
            next += requests(carryOut(j, b).use { core.resolveStored(req.getInt("id").toUInt(), it) })
        }
        queue = next
    }
    return log
}

private val bytes = byteArrayOf(0, 1, 2, -2, -1)

private fun task(id: String, title: String, order: String) = JSONObject()
    .put("id", id).put("spaceId", "s1").put("keyId", "s1:1")
    .put("payload", JSONObject().put("type", "item").put("schema", 4).put("t", "0000000070000dev1")
        .put("fields", JSONObject().put("title", title).put("order", order)))
    .put("seq", 3).put("dirty", false).put("rev", 1)
    .put("synced", JSONObject.NULL).put("pending", JSONObject.NULL)

/** The device's storage key (the Keystore keeps it in the app), and a fresh seed for each open. */
private const val KEY = "BQwTGiEoLzY9REtSWWBnbnV8g4qRmJ+mrbS7wsnQ194="
private fun open(path: String, key: String = KEY) =
    SqliteStore.open(path, key, ByteArray(32).also { SecureRandom().nextBytes(it) })

private fun storage(op: String) = JSONObject().put("effect", "storage").put("op", op)

class SqliteStoreTest {
    private fun file() = Files.createTempDirectory("ensydo-store").also { it.toFile().deleteOnExit() }
        .resolve("store.db").toString()

    @Test
    fun theCoreOpensAndCompletesATaskOnSqliteAndItIsThereAfterReopening() {
        val path = file()
        val store = open(path)
        val a = task("a", "First", "a0").put("pending", JSONObject()
            .put("space_id", "s1").put("id", "a").put("key_id", "s1:1").put("seq", 4).put("ciphertext", bytes))
        val rows = JSONArray(listOf(a, task("b", "Second", "a1")).map {
            JSONObject().put("baseRev", 0).put("baseSeq", 0).put("record", it)
        })
        assertEquals(0, store.carry(storage("putIfUnchanged").put("rows", rows)).getJSONArray("conflicts").length())

        val core = Core()
        val open = JSONObject().put("feature", "list").put("event", "open").put("spaceId", "s1")
        assertEquals(listOf("storage:bySpace", "render", "render"), store.run(core, open))
        // Both tasks are in the store, and open with its key.
        val read = store.carry(storage("bySpace").put("spaceId", "s1")).getJSONArray("records")
        val titles = read.map { (it as JSONObject).getJSONObject("payload").getJSONObject("fields").getString("title") }.sorted()
        assertEquals(listOf("First", "Second"), titles)

        val complete = JSONObject().put("feature", "complete").put("event", "complete")
            .put("id", "a").put("now", "2026-12-13T10:00:00.000Z").put("stamp", "0000000080000dev1")
        assertEquals(listOf("storage:getMany", "storage:putIfUnchanged", "sync:pushSoon", "render"), store.run(core, complete))

        // The app starts again: the same file, a new store.
        val again = open(path)
        val many = again.carry(storage("getMany").put("ids", JSONArray(listOf("a", "missing"))))
        assertEquals("many", many.getString("answer"))
        val stored = many.getJSONArray("records").getJSONObject(0)
        assertEquals(2L, stored.getLong("rev"))
        assertTrue(stored.getBoolean("dirty"))
        assertEquals("2026-12-13T10:00:00.000Z", stored.getJSONObject("payload").getJSONObject("fields").getString("completedAt"))
        assertContentEquals(bytes, stored.getJSONObject("pending").get("ciphertext") as ByteArray)
        assertTrue(many.getJSONArray("records").isNull(1))
        // Sealed: in the file, the title is nowhere; with another key, nothing opens.
        assertTrue("First" !in String(java.io.File(path).readBytes() + (java.io.File("$path-wal").takeIf { it.exists() }?.readBytes() ?: ByteArray(0)), Charsets.ISO_8859_1))
        open(path, key = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=").use { other ->
            assertEquals("failed", other.carry(storage("getMany").put("ids", JSONArray(listOf("a")))).getString("answer"))
        }
        store.close()
        again.close()
    }

    @Test
    fun aStartShowsTheScreensKeptByTheLastRunBeforeEveryRecordIsRead() {
        val path = file()
        val store = open(path)
        val list = task("s1", "", "").put("payload", JSONObject().put("type", "list").put("schema", 4)
            .put("t", "0000000070000dev1").put("fields", JSONObject().put("name", "Work").put("order", "a0")))
        val a = task("a", "Today's", "a0")
        a.getJSONObject("payload").getJSONObject("fields").put("start", JSONObject().put("date", "2026-12-15").put("time", JSONObject.NULL))
        val rows = JSONArray(listOf(list, a).map { JSONObject().put("baseRev", 0).put("baseSeq", 0).put("record", it) })
        assertEquals(0, store.carry(storage("putIfUnchanged").put("rows", rows)).getJSONArray("conflicts").length())
        val start = JSONObject().put("feature", "screens").put("event", "start")
            .put("now", 1797395400000L).put("zone", "America/New_York").put("me", "u1").put("inboxName", "Inbox")
            .put("language", JSONObject().put("language", "en").put("dayFirst", false))
        val today = JSONObject().put("screen", "today")
        val show = JSONObject().put("feature", "screens").put("event", "show").put("key", today)
        val keep = JSONObject().put("feature", "screens").put("event", "keep")
        Core().use { core ->
            // The kept screens (none yet), then the spaces and every record.
            assertEquals(listOf("storage:getMeta", "storage:getMeta", "storage:all"), store.runStored(core, start))
            // Today isn't shown: it's kept all the same.
            assertEquals(listOf("storage:setMeta"), store.runStored(core, keep))
        }

        // The next run: Today shows what was kept as soon as that's read, before every record is.
        Core().use { core ->
            val (j, b) = toParts(start)
            val read = requests(core.update(j, b)).single { it.getJSONObject("effect").getString("effect") == "storage" }
            assertEquals("getMeta", read.getJSONObject("effect").getString("op"))
            store.runStored(core, show)
            assertEquals("loading", JSONObject(core.screen(today.toString())!!).getString("screen"))
            val (rj, rb) = toParts(read.getJSONObject("effect"))
            val next = store.carryOut(rj, rb).use { core.resolveStored(read.getInt("id").toUInt(), it) }
            // Today is told; the calendar files are asked for next (Today's events), then the spaces and every record.
            assertEquals(listOf("calendars", "getMeta", "all"), requests(next).filter { !it.isNull("id") }.map { it.getJSONObject("effect").getString("op") })
            val model = JSONObject(core.screen(today.toString())!!)
            assertEquals("today", model.getString("screen"))
            val ids = model.getJSONArray("groups").flatMap { g -> (g as JSONObject).getJSONArray("rows").map { (it as JSONObject).getString("id") } }
            assertEquals(listOf("a"), ids)
        }
        store.close()
    }

    @Test
    fun metaAndItsCompareAndSet() {
        val store = open(file())
        val setIf = { expected: String?, value: String ->
            store.carry(storage("setMetaIf").put("key", "q").put("expected", expected ?: JSONObject.NULL).put("value", value))
                .getJSONArray("conflicts").length()
        }
        assertEquals(0, setIf(null, "1"))
        assertEquals(1, setIf(null, "2"))
        assertEquals(0, setIf("1", "3"))
        assertEquals("3", store.carry(storage("getMeta").put("key", "q")).getString("value"))
        assertEquals("done", store.carry(storage("clear")).getString("answer"))
        assertTrue(store.carry(storage("getMeta").put("key", "q")).isNull("value"))
        store.close()
    }

    @Test
    fun badInputIsATypedKotlinException() {
        open(file()).use { store ->
            assertFailsWith<StoreException.Decode> { store.answer("""{"effect":"storage","op":"nope"}""", ByteArray(0)) }
            // Another effect never reaches the store.
            assertFailsWith<StoreException.Decode> { store.answer("""{"effect":"sync","op":"pushSoon"}""", ByteArray(0)) }
        }
        assertFailsWith<StoreException.Open> { open("/nonexistent/dir/store.db") }
        assertFailsWith<StoreException.Open> { open(file(), key = "not a key") }
        assertFailsWith<StoreException.Open> { SqliteStore.open(file(), KEY, ByteArray(31)) }
    }
}
