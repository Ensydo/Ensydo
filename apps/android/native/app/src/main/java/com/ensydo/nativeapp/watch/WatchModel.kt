package com.ensydo.nativeapp.watch

import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.TaskRow
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** A task of the core's `watch` screen; [occ]: its occurrence, given back with a tick. */
data class WatchTask(
    val id: String,
    val title: String,
    val due: DateFact?,
    val late: Boolean,
    val priority: Int,
    val occ: String,
    val notes: String,
    val checklist: WatchChecklist?,
)

/** The first [lines] (`{ text, done }`, as the watch reads them) of a checklist with [total]. */
data class WatchChecklist(val lines: JSONArray, val done: Int, val total: Int)

/** A list a new task can go to; [area]: what's said before its name, null for none. */
data class WatchList(val id: String, val name: String, val inbox: Boolean, val area: WatchArea?)

/** [kind]: `named`, `sharedWithYou` or `default`. */
data class WatchArea(val kind: String, val name: String)

/** The core's `watch` screen (crates/ensydo-core/src/screens/watch.rs); [nextDayAt]: when its Today is another day's. */
data class WatchModel(
    val today: List<WatchTask>,
    val upcoming: List<WatchTask>,
    val inbox: List<WatchTask>,
    val lists: List<WatchList>,
    val nextDayAt: Long?,
    /** The clock its times are shown on: `auto`, `24` or `12`. */
    val timeFormat: String = "auto",
) {
    companion object {
        /** Null while the core's model is another (loading). */
        fun parse(json: String): WatchModel? {
            val m = JSONObject(json).takeIf { it.optString("screen") == "watch" } ?: return null
            fun tasks(key: String) = objects(m.optJSONArray(key)).map(::task)
            return WatchModel(
                tasks("today"),
                tasks("upcoming"),
                tasks("inbox"),
                objects(m.optJSONArray("lists")).map(::list),
                if (m.isNull("nextDayAt")) null else m.optLong("nextDayAt"),
                m.optString("timeFormat", "auto"),
            )
        }

        private fun task(t: JSONObject) = WatchTask(
            t.getString("id"),
            t.optString("title"),
            t.optJSONObject("due")?.let(TaskRow::date),
            t.optBoolean("late"),
            t.optInt("priority"),
            t.optString("occ"),
            t.optString("notes"),
            t.optJSONObject("checklist")?.let { WatchChecklist(it.getJSONArray("lines"), it.optInt("done"), it.optInt("total")) },
        )

        private fun list(l: JSONObject) = WatchList(
            l.getString("id"),
            l.optString("name"),
            l.optBoolean("inbox"),
            l.optJSONObject("area")?.let { WatchArea(it.optString("kind"), it.optString("name")) },
        )

        private fun objects(a: JSONArray?): List<JSONObject> = if (a == null) emptyList() else (0 until a.length()).mapNotNull(a::optJSONObject)
    }
}

/** What the watch sends ([WatchLink.ADD] and [WatchLink.DONE]); what a message leaves out is empty. */
data class WatchMessage(val qid: String, val title: String, val list: String, val start: String, val id: String, val occ: String) {
    companion object {
        /** Null when it isn't one. */
        fun parse(data: ByteArray): WatchMessage? = try {
            val m = JSONObject(String(data, Charsets.UTF_8))
            WatchMessage(m.optString("qid"), m.optString("title"), m.optString("list"), m.optString("start"), m.optString("id"), m.optString("occ"))
                .takeIf { it.qid.isNotEmpty() }
        } catch (_: JSONException) {
            null
        }
    }
}

/** A task from the watch that waits ([WatchLink.again]) for the [user] it was added for; [local]: a local profile, or the account it's becoming. */
class WaitingAdd(val id: String, val title: String, val at: Long, val list: String, val start: String, val user: String, val local: Boolean) {
    fun json(): String = JSONObject().put("id", id).put("title", title).put("at", at).put("list", list).put("start", start)
        .put("user", user).put("local", local).toString()

    companion object {
        /** Throws a [JSONException] when it isn't one. */
        fun parse(json: String): WaitingAdd {
            val o = JSONObject(json)
            return WaitingAdd(o.getString("id"), o.getString("title"), o.getLong("at"), o.getString("list"), o.getString("start"), o.getString("user"), o.getBoolean("local"))
        }
    }
}

/** A message from the watch as it came ([WatchLink.hold]): its [path], its [body] and when ([at]). */
class HeldMessage(val path: String, val body: String, val at: Long) {
    fun json(): String = JSONObject().put("path", path).put("body", body).put("at", at).toString()

    companion object {
        /** Throws a [JSONException] when it isn't one. */
        fun parse(json: String): HeldMessage = JSONObject(json).let { HeldMessage(it.getString("path"), it.getString("body"), it.getLong("at")) }
    }
}
