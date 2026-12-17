package com.ensydo.nativeapp.ui.dates

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.DateFact
import org.json.JSONArray
import org.json.JSONObject

/** A date and its time (`HH:MM`, null for all day), as the core stores a start or deadline. */
@Immutable
data class Due(val date: String, val time: String?)

/**
 * A day the When picker offers as a tile (the core's `QuickDay`): [kind] is `today`, `evening`,
 * `tomorrow`, `nextWeek` (a start) or `friday` (a deadline); [on] it's what the task has; [note]
 * what a deadline's tile says under it (`weekday` or `dayMonth`).
 */
@Immutable
data class QuickDay(val kind: String, val date: String, val on: Boolean, val note: String?)

/**
 * The task card's When chip and picker (`DueEditor.svelte`): the core's task card
 * (`crates/ensydo-core/src/screens/task.rs`, `row`, `when` and `picker`), facts only. The sheet
 * words and draws them; a tap is a [WhenEdit].
 */
@Immutable
data class WhenModel(
    /** The task's start and deadline as its row says them; null when unset. */
    val start: DateFact?,
    val deadline: DateFact?,
    val someday: Boolean,
    val repeats: Boolean,
    val reminds: Boolean,
    /** The chip's colour: `late`, `now` or null. */
    val tone: String?,
    /** The start the picker works from: the task's, or today's as a draft ([draft]). */
    val pickerStart: Due?,
    val draft: Boolean,
    val deadlineDue: Due?,
    val quick: List<QuickDay>,
    val deadlineQuick: List<QuickDay>,
    /** Days left to the deadline in its last week, else null. */
    val countdown: Int?,
) {
    /** Anything set that Clear takes away. */
    val any: Boolean get() = start != null || deadline != null || someday || repeats

    companion object {
        /** The core's task card. Call it off the main thread. */
        fun parse(card: JSONObject): WhenModel {
            val row = card.getJSONObject("row")
            val picker = card.optJSONObject("picker") ?: JSONObject()
            val deadline = row.optJSONObject("deadline")
            return WhenModel(
                start = row.optJSONObject("start")?.let(::fact),
                deadline = deadline?.let(::fact),
                someday = row.optBoolean("someday"),
                repeats = row.optBoolean("repeats"),
                reminds = row.optBoolean("reminds"),
                tone = card.optJSONObject("when")?.text("tone"),
                pickerStart = picker.optJSONObject("start")?.let { Due(it.getString("date"), it.text("time")) },
                draft = picker.optBoolean("draft"),
                deadlineDue = deadline?.let { Due(it.getString("date"), it.text("time")) },
                quick = days(picker.optJSONArray("quick")),
                deadlineQuick = days(picker.optJSONArray("deadlineQuick")),
                countdown = if (picker.isNull("countdown")) null else picker.optInt("countdown"),
            )
        }

        private fun fact(d: JSONObject) = DateFact(d.getString("date"), d.text("time"), d.optInt("days"), d.text("word") ?: "date")

        private fun days(a: JSONArray?): List<QuickDay> = if (a == null) emptyList() else List(a.length()) { i ->
            a.getJSONObject(i).let { QuickDay(it.getString("kind"), it.getString("date"), it.optBoolean("on"), it.text("note")) }
        }

        private fun JSONObject.text(key: String): String? = if (isNull(key)) null else optString(key).ifEmpty { null }
    }
}

/**
 * A tap in the When picker: one `when` event of the core (`crates/ensydo-core/src/features/when.rs`
 * `Edit`), which works out and writes the change. [into] fills in the event's JSON on the core's thread.
 */
sealed interface WhenEdit {
    fun into(o: JSONObject)

    /** A day picked in the calendar. */
    data class Start(val date: String) : WhenEdit {
        override fun into(o: JSONObject) { o.put("edit", "start").put("date", date) }
    }

    /** A quick tile: its day, and This Evening. */
    data class Quick(val date: String, val evening: Boolean) : WhenEdit {
        override fun into(o: JSONObject) { o.put("edit", "quick").put("date", date).put("evening", evening) }
    }

    /** The start's or the deadline's time (`HH:MM`), or all day (null). */
    data class Time(val deadline: Boolean, val time: String?) : WhenEdit {
        override fun into(o: JSONObject) {
            o.put("edit", "time").put("which", if (deadline) "deadline" else "start").put("time", time ?: JSONObject.NULL)
        }
    }

    /** The deadline's day, or none. */
    data class Deadline(val date: String?) : WhenEdit {
        override fun into(o: JSONObject) { o.put("edit", "deadline").put("date", date ?: JSONObject.NULL) }
    }

    /** Every date taken away (Clear). */
    data object Clear : WhenEdit {
        override fun into(o: JSONObject) { o.put("edit", "clear") }
    }
}
