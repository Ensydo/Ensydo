package com.ensydo.nativeapp.feedback

import androidx.compose.runtime.Immutable
import org.json.JSONArray
import org.json.JSONObject

/** One message of a thread: the person's, or ([team]) the team's; [waiting] to go, or never sent ([failed]). */
@Immutable
data class FeedbackMessage(
    val id: String,
    val team: Boolean,
    val text: String,
    val at: String,
    val waiting: Boolean = false,
    val failed: Boolean = false,
    val screenshot: Boolean = false,
    val error: Boolean = false,
)

/** A thread: what the person sent and the answers; [status] is `waiting`, `failed`, `sent`, `replied` or `fixed` (in [fixedIn]). */
@Immutable
data class FeedbackThread(
    val id: String,
    val status: String,
    val fixedIn: String?,
    val createdAt: String,
    val messages: List<FeedbackMessage>,
    /** The team's newest reply wasn't seen yet. */
    val unread: Boolean = false,
)

/** The feedback sent from this device, newest first, as the core keeps it (`feedbackThreads`). */
@Immutable
data class FeedbackThreads(val threads: List<FeedbackThread> = emptyList()) {
    /** Some thread has a reply not seen yet. */
    val unread: Boolean get() = threads.any { it.unread }

    companion object {
        fun parse(call: JSONObject): FeedbackThreads {
            val unread = call.optJSONArray("unread") ?: JSONArray()
            val news = List(unread.length()) { unread.getString(it) }.toSet()
            return FeedbackThreads(call.optJSONArray("threads").objects { thread(it, it.getString("id") in news) })
        }

        private fun thread(o: JSONObject, unread: Boolean) = FeedbackThread(
            o.getString("id"),
            o.optString("status"),
            if (o.isNull("fixedIn")) null else o.getString("fixedIn"),
            o.optString("createdAt"),
            o.optJSONArray("messages").objects { m ->
                FeedbackMessage(
                    m.getString("id"),
                    m.optBoolean("team"),
                    m.optString("text"),
                    m.optString("at"),
                    m.optBoolean("waiting"),
                    m.optBoolean("failed"),
                    m.optBoolean("screenshot"),
                    m.optBoolean("error"),
                )
            },
            unread,
        )

        private fun <T> JSONArray?.objects(read: (JSONObject) -> T): List<T> = if (this == null) emptyList() else List(length()) { read(getJSONObject(it)) }
    }
}
