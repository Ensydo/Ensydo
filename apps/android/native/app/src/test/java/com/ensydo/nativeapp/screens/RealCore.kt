package com.ensydo.nativeapp.screens

import com.ensydo.nativeapp.core.CoreLibrary
import com.ensydo.nativeapp.core.rust
import org.json.JSONArray
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.Core
import java.io.File

/**
 * The real core on the JVM for the timing tests (`-PrustLib=crates/target/debug` after
 * `crates/dev/core-kotlin.sh`), over [records] kept in memory: it answers the storage requests a
 * step makes, as the app's SQLite store would.
 */
class RealCore(private val records: Map<String, JSONObject>) : AutoCloseable {
    private val before = tasks()
    private val core = rust { Core() }

    /**
     * The thread the core works on: the one that came with it. It has the name of the thread that
     * made it, as Rust gives it none; the JVM's own have theirs. Null where Linux doesn't list them.
     */
    private var coreThread: File? = null

    /**
     * What this thread and the core's have worked so far (ns): what the scale tests measure. By the
     * clock, a busy machine (the tests run in several processes) makes one size wait and not the
     * other, which read as growth. Without Linux it's the clock.
     */
    fun worked(): Long {
        val thread = coreThread ?: return System.nanoTime()
        // Its time is whole once it sleeps again, just after it answered.
        while (thread.read("stat")?.substringAfterLast(") ")?.startsWith("R") == true) Thread.yield()
        return ownWork() + requireNotNull(thread.read("schedstat")).substringBefore(' ').toLong()
    }

    /** Starts the screens on 2026-12-15 at noon in Berlin, and loads [records]. */
    fun start() {
        run(
            screens("start").put("now", NOON).put("zone", "Europe/Berlin").put("me", "u1").put("inboxName", "Inbox")
                .put("language", JSONObject().put("language", "en").put("dayFirst", true)),
        )
        val mine = File("/proc/thread-self").read("comm")
        coreThread = before?.let { old -> (tasks().orEmpty() - old).single { it.read("comm") == mine } }
    }

    /** Sends [event] and answers the storage requests that follow until none is left. */
    fun run(event: JSONObject) {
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

    /** Quick add's reading of [input] (`Core.quick_add`). */
    fun quickAdd(input: String): String = core.quickAdd(input)

    /** A new task's checklist button (`Core.draft_checklist`). */
    fun draftChecklist(input: String): String = core.draftChecklist(input)

    /** What's in a Google Keep Takeout (`Core.import_keep`). */
    fun importKeep(input: String): String? = core.importKeep(input)

    /** The model the core published for [key]. */
    fun screen(key: String): String = requireNotNull(core.screen(key)) { "no model for $key" }

    override fun close() = core.close()

    companion object {
        /** 2026-12-15 12:00 in Berlin. */
        const val NOON = 1797332400000L

        /**
         * Whether the core's library is on the JVM's path (`-PrustLib`): it's loaded then, as a
         * test's first call beside a view model that still opens would wait forever ([CoreLibrary]).
         */
        val available: Boolean get() = (System.getProperty("jna.library.path") != null).also { if (it) CoreLibrary.load() }

        /** What the calling thread worked (ns). By reflection: Android's library has no `java.lang.management`. */
        private fun ownWork(): Long = threadTime.invoke(threads) as Long

        private val threads = Class.forName("java.lang.management.ManagementFactory").getMethod("getThreadMXBean").invoke(null)
        private val threadTime = Class.forName("java.lang.management.ThreadMXBean").getMethod("getCurrentThreadCpuTime")

        /** This process's threads as Linux lists them; null where it doesn't (macOS). */
        private fun tasks(): Set<File>? = File("/proc/self/task").listFiles()?.toSet()

        private fun File.read(name: String): String? = runCatching { resolve(name).readText().trim() }.getOrNull()

        fun screens(event: String): JSONObject = JSONObject().put("feature", "screens").put("event", event)

        /** A stored record of list [space], as the app's store gives them. */
        fun record(id: String, fields: JSONObject, type: String = "item", rev: Long = 1, space: String = "l"): JSONObject = JSONObject()
            .put("id", id).put("spaceId", space).put("keyId", "$space:1")
            .put("payload", JSONObject().put("type", type).put("schema", 4).put("t", "0000000070000dev1").put("fields", fields))
            .put("seq", 1).put("dirty", false).put("rev", rev).put("synced", JSONObject.NULL).put("pending", JSONObject.NULL)
    }
}
