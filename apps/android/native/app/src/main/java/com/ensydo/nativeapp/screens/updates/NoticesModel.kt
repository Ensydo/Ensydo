package com.ensydo.nativeapp.screens.updates

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.ui.account.DeviceName
import org.json.JSONArray
import org.json.JSONObject

/** Where a notice's record is in its space's sync (the core's `Told`): what a swipe marks seen. */
@Immutable
data class Told(val space: String, val seq: Long)

/** Someone else's change the user hears about (the core's notices.rs `Notice`). */
@Immutable
data class Notice(
    val key: String,
    /** `assigned`, `completed`, `added` or `comment`. */
    val kind: String,
    val cancelled: Boolean,
    val listId: String,
    /** The list, as the card names it; null when the core hasn't it. */
    val list: FeedList?,
    val taskId: String,
    /** Who; null: "Someone". */
    val by: CardAssignee?,
    /** The task's title (empty: "Untitled"), cut when [line] follows it. */
    val subject: String,
    /** A comment's first line. */
    val line: String?,
    val at: Long,
    /** Fresh: told by itself; else with the rest of a catch-up. */
    val live: Boolean,
    val told: Told?,
    /** The task's link (`/t/<code>`): what a tap opens. */
    val link: String,
)

/** Several notices as one card (the core's `Summary`). */
@Immutable
data class NoticeSummary(
    /** One person doing one thing: "Ana completed 3 tasks"; else "N updates". */
    val same: Boolean,
    val count: Int,
    val by: CardAssignee?,
    /** Their list when all are in one. */
    val listId: String?,
    /** That list. */
    val list: FeedList?,
    val taskIds: List<String>,
)

/** One change on the own card (the core's `OwnChange`). */
@Immutable
data class OwnChange(val said: Said, val detail: Detail?, val dateOnly: Boolean)

/** A task on the own card. */
@Immutable
data class OwnLine(val taskId: String, val subject: String, val changes: List<OwnChange>)

/** The user's own edits on another device (the core's `OwnCard`). */
@Immutable
data class OwnCard(
    /** A new round: news folded in, its time starts over. */
    val round: Int,
    val device: DeviceName,
    /** `phone`, `computer` or `terminal`. */
    val icon: String,
    val count: Int,
    val lines: List<OwnLine>,
    val listId: String,
    val taskId: String,
    val others: List<String>,
)

/** The core's notices screen (`{"screen":"notices"}`): what a sync just brought in to tell. */
@Immutable
data class NoticesModel(
    val events: List<Notice>,
    val summary: NoticeSummary?,
    val own: OwnCard?,
    /** Tasks whose notification goes: their news was seen since, here or on another device. */
    val retract: List<String> = emptyList(),
) {
    companion object {
        const val KEY = """{"screen":"notices"}"""

        val Empty = NoticesModel(emptyList(), null, null)

        /** Null for the loading model. */
        fun parse(json: JSONObject): NoticesModel? {
            if (!json.has("events")) return null
            return NoticesModel(
                events = json.optJSONArray("events").objects().map(::notice),
                summary = json.optJSONObject("summary")?.let { s ->
                    NoticeSummary(
                        same = s.optBoolean("same"),
                        count = s.optInt("count"),
                        by = s.optJSONObject("by")?.let(::person),
                        listId = s.text("listId"),
                        list = s.optJSONObject("list")?.let(FeedParse::list),
                        taskIds = s.optJSONArray("taskIds").strings(),
                    )
                },
                own = json.optJSONObject("own")?.let(::own),
                retract = json.optJSONArray("retract").strings(),
            )
        }

        private fun person(j: JSONObject) = CardAssignee.of(j.getString("id"), j.optString("name"), j.optBoolean("you"), j.getJSONObject("avatar"))

        private fun notice(j: JSONObject) = Notice(
            key = j.getString("key"),
            kind = j.optString("kind"),
            cancelled = j.optBoolean("cancelled"),
            listId = j.optString("listId"),
            list = j.optJSONObject("list")?.let(FeedParse::list),
            taskId = j.optString("taskId"),
            by = j.optJSONObject("by")?.let(::person),
            subject = j.optString("subject"),
            line = j.text("line"),
            at = j.optDouble("at", 0.0).toLong(),
            live = j.optBoolean("live"),
            told = j.optJSONObject("told")?.let { Told(it.getString("space"), it.getLong("seq")) },
            link = j.optString("link"),
        )

        private fun own(j: JSONObject) = OwnCard(
            round = j.optInt("round"),
            device = DeviceName.parse(j.getJSONObject("device")),
            icon = j.optString("icon"),
            count = j.optInt("count"),
            lines = j.optJSONArray("lines").objects().map { l ->
                OwnLine(
                    taskId = l.getString("taskId"),
                    subject = l.optString("subject"),
                    changes = l.optJSONArray("changes").objects().map { c ->
                        OwnChange(FeedParse.said(c), c.optJSONObject("detail")?.let(FeedParse::detail), c.optBoolean("dateOnly"))
                    },
                )
            },
            listId = j.optString("listId"),
            taskId = j.optString("taskId"),
            others = j.optJSONArray("others").strings(),
        )

        private fun JSONArray?.objects(): List<JSONObject> =
            this?.let { a -> (0 until a.length()).mapNotNull { a.optJSONObject(it) } }.orEmpty()

        private fun JSONArray?.strings(): List<String> =
            this?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()

        private fun JSONObject.text(key: String): String? = if (!has(key) || isNull(key)) null else optString(key).ifEmpty { null }
    }
}
