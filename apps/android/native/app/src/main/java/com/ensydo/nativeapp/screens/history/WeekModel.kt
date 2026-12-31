package com.ensydo.nativeapp.screens.history

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.RowRefs
import org.json.JSONObject

/** A day of Your week and how many tasks the user got done on it (the core's `WeekDay`). */
@Immutable
data class WeekDay(
    /** `YYYY-MM-DD`. */
    val date: String,
    val done: Int,
)

/** A task that has waited too long, and how long: [count] of [unit] (the core's `Waiting`). */
@Immutable
data class Waiting(val row: TaskRow, val count: Int, val unit: Unit) {
    enum class Unit { Days, Weeks, Months }
}

/** Your week (the core's `week` screen, screens/week.rs), in its order. */
@Immutable
data class WeekModel(
    /** The last seven days, today last. */
    val days: List<WeekDay>,
    val done: Int,
    /** The longest first. */
    val waiting: List<Waiting>,
    /** With those not in [waiting]. */
    val waitingCount: Int,
) {
    companion object {
        /** Parses the core's model; off the main thread ([WeekViewModel]). */
        fun parse(json: JSONObject): WeekModel {
            val refs = RowRefs.of(json)
            val days = json.getJSONArray("days")
            val waiting = json.getJSONArray("waiting")
            return WeekModel(
                days = (0 until days.length()).map { i -> days.getJSONObject(i).let { WeekDay(it.getString("date"), it.getInt("done")) } },
                done = json.getInt("done"),
                waiting = (0 until waiting.length()).map { i ->
                    val w = waiting.getJSONObject(i)
                    Waiting(
                        TaskRow.parse(w.getJSONObject("row"), refs),
                        w.getInt("count"),
                        when (w.getString("unit")) {
                            "days" -> Waiting.Unit.Days
                            "weeks" -> Waiting.Unit.Weeks
                            else -> Waiting.Unit.Months
                        },
                    )
                },
                waitingCount = json.getInt("waitingCount"),
            )
        }
    }
}
