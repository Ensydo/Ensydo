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
        val rows = db?.get(q.getString("table")) ?: throw OldDataException("missing")
        val key = if (q.getString("table") in listOf("meta", "drafts")) "key" else "id"
        return when (op) {
            "rows" -> {
                check(q.has("after"))
                // Pages of two, so there are several.
                val left = rows.filter { q.isNull("after") || it.getString(key) > q.getString("after") }
                val page = left.take(2)
                JSONObject().put("rows", JSONArray(page).toString()).put("last", if (page.size == left.size) JSONObject.NULL else page.last().getString(key))
            }
            "keys" -> JSONArray(rows.map { it.getString(key) })
            "row" -> rows.find { it.getString(key) == q.getString("key") }?.let { row ->
                val out = JSONObject(row.toString())
                row.optJSONObject("data")?.getString("\$b")?.let { b ->
                    val bytes = Base64.decode(b, Base64.NO_WRAP)
                    if (bytes.size > BIG) out.put("data", JSONObject().put("\$big", bytes.size).put("\$at", JSONArray(listOf("data"))))
                }
                out.toString()
            }
            "part" -> {
                val row = rows.first { it.getString(key) == q.getString("key") }
                val bytes = Base64.decode(row.getJSONObject("data").getString("\$b"), Base64.NO_WRAP)
                val from = q.getInt("from")
                Base64.encodeToString(bytes.copyOfRange(from, minOf(from + 3 * BIG, bytes.size)), Base64.NO_WRAP)
            }
            else -> throw OldDataException("missing")
        }
    }

    companion object {
        const val BIG = 100
    }
}
