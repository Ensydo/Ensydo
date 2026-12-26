package com.ensydo.nativeapp.movein

import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject

/** The old app's storage as assets/movein/page.js answers from it, in memory. */
class FakeOldData : OldData {
    val local = LinkedHashMap<String, String>()

    /** Database → table → rows, in the order of their keys. */
    val dbs = LinkedHashMap<String, LinkedHashMap<String, List<JSONObject>>>()
    var version = 130

    /** Keys of rows the WebView itself can't read: every page with one of them fails. */
    val broken = mutableSetOf<String>()

    /** Keys of rows the page doesn't outlive, and how often each does that. */
    val deadly = mutableMapOf<String, Int>()
    private var lost = false

    /** Another page. */
    fun reopen() = apply { lost = false }

    private fun read(key: String) {
        val more = deadly[key] ?: return
        if (more == 0) return
        deadly[key] = more - 1
        lost = true
        throw OldDataException("renderer", lost = true)
    }

    /** Runs before each answer: a test changes the source, or throws. */
    var before: (String, JSONObject) -> Unit = { _, _ -> }
    val asked = mutableListOf<String>()

    fun table(db: String, table: String, rows: List<JSONObject>) {
        val key = if (table in listOf("meta", "drafts")) "key" else "id"
        dbs.getOrPut(db) { LinkedHashMap() }[table] = rows.sortedBy { it.getString(key) }
    }

    fun meta(db: String, vararg values: Pair<String, String>) =
        table(db, "meta", values.map { (k, v) -> JSONObject().put("key", k).put("value", v) })

    override suspend fun ask(op: String, q: JSONObject): Any? {
        if (lost) throw OldDataException("renderer", lost = true)
        before(op, q)
        asked += op
        val db = dbs[q.optString("db")]
        if (op == "about") return JSONObject().put("dbs", JSONArray(dbs.keys)).put("local", JSONObject(local as Map<*, *>))
        if (op == "open") {
            db ?: return null
            val counts = JSONObject()
            for ((name, rows) in db) counts.put(name, rows.size)
            return JSONObject().put("version", version).put("tables", counts)
        }
        if (op == "forget") {
            q.getJSONArray("values").each { local.remove(it as String) }
            q.getJSONArray("rows").each { r ->
                val (t, k) = (r as JSONObject).getString("table") to r.getString("key")
                dbs[r.getString("db")]?.computeIfPresent(t) { _, rows -> rows.filter { it.getString("key") != k } }
            }
            q.getJSONArray("dbs").each { dbs.remove(it as String) }
            return null
        }
        val rows = db?.get(q.getString("table")) ?: throw OldDataException("missing")
        val key = if (q.getString("table") in listOf("meta", "drafts")) "key" else "id"
        return when (op) {
            "rows" -> {
                check(q.has("after"))
                // Pages of two, so there are several.
                val left = rows.filter { q.isNull("after") || it.getString(key) > q.getString("after") }
                val page = left.take(minOf(2, q.optInt("limit", 2)))
                for (r in page) read(r.getString(key))
                for (r in page) if (r.getString(key) in broken) throw OldDataException("unreadable")
                JSONObject().put("rows", JSONArray(page).toString()).put("last", if (page.size == left.size) JSONObject.NULL else page.last().getString(key))
            }
            "keys" -> JSONArray(rows.map { it.getString(key) })
            "row" -> rows.find { it.getString(key) == q.getString("key") }?.also { read(it.getString(key)) }?.let { plain(JSONObject(it.toString()), emptyList()).toString() }
            "part" -> {
                var v: Any = rows.first { it.getString(key) == q.getString("key") }
                val at = q.getJSONArray("at")
                for (i in 0 until at.length()) v = if (v is JSONArray) v.get(at.getInt(i)) else (v as JSONObject).get(at.getString(i))
                val bytes = Base64.decode((v as JSONObject).getString("\$b"), Base64.NO_WRAP)
                val from = q.getInt("from")
                Base64.encodeToString(bytes.copyOfRange(from, minOf(from + 3 * BIG, bytes.size)), Base64.NO_WRAP)
            }
            else -> throw OldDataException("missing")
        }
    }

    private fun JSONArray.each(act: (Any) -> Unit) = (0 until length()).forEach { act(get(it)) }

    /** The page's `plain`: bytes over [BIG] as `$big`, to be asked for in parts. */
    private fun plain(v: Any, at: List<Any>): Any {
        if (v is JSONArray) return JSONArray((0 until v.length()).map { plain(v.get(it), at + it) })
        if (v !is JSONObject) return v
        val b = v.opt("\$b") as? String
        if (b == null) return JSONObject().apply { for (k in v.keys()) put(k, plain(v.get(k), at + k)) }
        val size = Base64.decode(b, Base64.NO_WRAP).size
        if (size <= BIG) return v
        return JSONObject().put("\$big", size).put("\$at", JSONArray(at)).put("\$blob", v.opt("\$blob"))
    }

    companion object {
        const val BIG = 100
    }
}
