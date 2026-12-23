package com.ensydo.nativeapp.screens.settings

import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.time.Instant
import java.time.ZoneOffset

/** Todoist didn't take the token (401/403). */
class TodoistAuthException : IOException("token refused")

/** Todoist answered with [status], not with the account. */
class TodoistStatusException(val status: Int) : IOException("Todoist answered $status")

/** Todoist's answer was longer than [TodoistFetch.MAX_ANSWER_BYTES]. */
class TodoistTooLargeException : IOException("Todoist's answer is too large")

/** What a request to Todoist answered: its status and body. */
class TodoistAnswer(val status: Int, val body: String)

/**
 * Reading a Todoist account (Settings › Import, the web's `todoist.ts` `readTodoist`): this phone
 * asks Todoist's API with the personal API token the user pasted, and nothing else sees it (not
 * our server, not storage, not the log). One sync call for everything open, then the tasks
 * completed in the last [COMPLETED_MONTHS] months (Todoist hands those out 3 months at a time; a
 * plan without the completed archive gets none), as `completed`. The core maps the answer
 * (`features::import::todoist`). Blocking: call it off the main thread.
 */
object TodoistFetch {
    private const val API = "https://api.todoist.com/api/v1"

    /** How far back completed tasks are read. */
    const val COMPLETED_MONTHS = 12

    /** The most one answer may hold: an account far larger than any real one, and still well within memory. */
    const val MAX_ANSWER_BYTES = 64 * 1024 * 1024

    /** One request: [get] with the token's header ([body]: a form POST). */
    fun interface Get {
        fun fetch(url: String, auth: String, body: String?): TodoistAnswer
    }

    /** The platform's HTTP. */
    val http = Get { url, auth, body ->
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.connectTimeout = 15_000
            conn.readTimeout = 60_000
            // The token goes to Todoist only, never where a redirect points.
            conn.instanceFollowRedirects = false
            conn.setRequestProperty("Authorization", auth)
            if (body != null) {
                conn.requestMethod = "POST"
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded;charset=UTF-8")
                conn.outputStream.use { it.write(body.toByteArray()) }
            }
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            TodoistAnswer(status, stream?.use { readCapped(it) }.orEmpty())
        } finally {
            conn.disconnect()
        }
    }

    /** [input] as UTF-8 text, at most [max] bytes of it: more is [TodoistTooLargeException]. */
    internal fun readCapped(input: java.io.InputStream, max: Int = MAX_ANSWER_BYTES): String {
        val out = java.io.ByteArrayOutputStream()
        val buf = ByteArray(64 * 1024)
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            if (out.size() + n > max) throw TodoistTooLargeException()
            out.write(buf, 0, n)
        }
        return out.toString("UTF-8")
    }

    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8")

    /** The account read with [token] at [now], as the core's `Todoist` event takes it. */
    fun read(token: String, now: Instant = Instant.now(), get: Get = http): JSONObject {
        val t = token.trim()
        // A token is printable ASCII: anything else (a line break pasted with it) can't go in a header, and Todoist wouldn't take it.
        if (t.isEmpty() || t.any { it < '!' || it > '~' }) throw TodoistAuthException()
        val auth = "Bearer $t"
        val sync = get.fetch("$API/sync", auth, "sync_token=*&resource_types=${enc("[\"all\"]")}")
        if (sync.status == 401 || sync.status == 403) throw TodoistAuthException()
        if (sync.status !in 200..299) throw TodoistStatusException(sync.status)
        val data = JSONObject(sync.body)
        val completed = JSONArray()
        var until = now
        windows@ for (i in 0 until COMPLETED_MONTHS / 3) {
            val since = until.atZone(ZoneOffset.UTC).minusMonths(3).toInstant()
            var cursor: String? = null
            // A page cap, so a broken cursor can't loop forever.
            for (page in 0 until 100) {
                val q = "since=${enc(iso(since))}&until=${enc(iso(until))}&limit=200" + (cursor?.let { "&cursor=${enc(it)}" } ?: "")
                val r = get.fetch("$API/tasks/completed/by_completion_date?$q", auth, null)
                // No completed archive on this plan (or the endpoint moved): open tasks are what counts.
                if (r.status !in 200..299) break@windows
                val body = JSONObject(r.body)
                body.optJSONArray("items")?.let { for (j in 0 until it.length()) completed.put(it.get(j)) }
                cursor = body.optString("next_cursor").takeIf { body.has("next_cursor") && !body.isNull("next_cursor") && it.isNotEmpty() }
                if (cursor == null) break
            }
            until = since
        }
        return data.put("completed", completed)
    }

    /** `toISOString`: milliseconds, Z. */
    private fun iso(at: Instant): String = java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC).format(at)
}
