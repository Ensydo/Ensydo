package com.ensydo.wear

import android.content.Context
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.util.UUID

/**
 * What the user did on the watch and the phone hasn't taken yet: new tasks and ticks, in order.
 * Shown at once (ticked tasks leave Today and Upcoming), sent whenever the phone is reachable
 * (Phone.flush), and kept until it took them. Each has its own ID (`qid`), so the phone takes
 * one sent twice only once (WatchView.handle on the phone).
 */
object Outbox {
    const val PATH_ADD = "/ensydo/add"
    const val PATH_DONE = "/ensydo/done"
    private const val KEY = "outbox"
    /** A watch away from its phone for long still keeps a bounded list (the oldest go). */
    const val MAX = 200

    data class Entry(val qid: String, val path: String, val body: JSONObject) {
        fun bytes(): ByteArray = body.toString().toByteArray(Charsets.UTF_8)
    }

    private fun prefs(c: Context) = c.getSharedPreferences(Repo.PREFS, Context.MODE_PRIVATE)

    @Synchronized
    fun all(c: Context): List<Entry> {
        val a = try {
            JSONArray(prefs(c).getString(KEY, "[]"))
        } catch (_: JSONException) {
            JSONArray()
        }
        return (0 until a.length()).mapNotNull { i ->
            val e = a.optJSONObject(i) ?: return@mapNotNull null
            val body = e.optJSONObject("body") ?: return@mapNotNull null
            Entry(e.optString("qid"), e.optString("path"), body)
        }
    }

    @Synchronized
    private fun save(c: Context, entries: List<Entry>) {
        val a = JSONArray()
        for (e in entries.takeLast(MAX)) a.put(JSONObject().put("qid", e.qid).put("path", e.path).put("body", e.body))
        prefs(c).edit().putString(KEY, a.toString()).commit()
    }

    @Synchronized
    fun add(c: Context, title: String, list: String?, start: String? = null): Entry {
        val qid = UUID.randomUUID().toString()
        val body = JSONObject().put("qid", qid).put("title", title)
        if (!list.isNullOrEmpty()) body.put("list", list)
        // The page's date ("YYYY-MM-DD"), which the phone uses unless the title names one
        if (!start.isNullOrEmpty()) body.put("start", start)
        return Entry(qid, PATH_ADD, body).also { save(c, all(c) + it) }
    }

    @Synchronized
    fun done(c: Context, id: String, occ: String): Entry {
        val qid = UUID.randomUUID().toString()
        val body = JSONObject().put("qid", qid).put("id", id).put("occ", occ)
        return Entry(qid, PATH_DONE, body).also { save(c, all(c) + it) }
    }

    /** The phone took these. */
    @Synchronized
    fun remove(c: Context, qids: Set<String>) {
        if (qids.isEmpty()) return
        save(c, all(c).filter { it.qid !in qids })
    }

    /** Ticks waiting, as "id|occ" */
    fun ticked(entries: List<Entry>): Set<String> =
        entries.filter { it.path == PATH_DONE }.map { "${it.body.optString("id")}|${it.body.optString("occ")}" }.toSet()
}
