package com.ensydo.nativeapp.screens.history

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.RowRefs
import org.json.JSONObject

/** A day of History's Completed (the core's `completed.rs` `CompletedDay`). */
@Immutable
data class CompletedDay(
    /** `YYYY-MM-DD`. */
    val day: String,
    /** Days from today to it. */
    val days: Long,
    val thisYear: Boolean,
    /** How many were completed that day. */
    val count: Int,
    /** Folded on this device: no rows. */
    val folded: Boolean,
    val rows: List<TaskRow>,
)

/** History's Completed or Won't do (the core's `completed` screen), in its order. */
@Immutable
data class CompletedModel(
    val wontdo: Boolean,
    /** Some task is closed as won't do: the Won't do tab shows. */
    val hasWontdo: Boolean,
    val days: List<CompletedDay>,
    /** Older ones wait for a larger limit. */
    val more: Boolean,
) {
    companion object {
        /** Parses the core's model; off the main thread ([CompletedViewModel]). */
        fun parse(json: JSONObject): CompletedModel {
            val days = json.getJSONArray("days")
            val refs = RowRefs.of(json)
            return CompletedModel(
                wontdo = json.optBoolean("wontdo"),
                hasWontdo = json.optBoolean("hasWontdo"),
                days = (0 until days.length()).map { i ->
                    val d = days.getJSONObject(i)
                    val rows = d.getJSONArray("rows")
                    CompletedDay(
                        day = d.getString("day"),
                        days = d.optLong("days"),
                        thisYear = d.optBoolean("thisYear"),
                        count = d.optInt("count"),
                        folded = d.optBoolean("folded"),
                        rows = (0 until rows.length()).map { TaskRow.parse(rows.getJSONObject(it), refs) },
                    )
                },
                more = json.optBoolean("more"),
            )
        }
    }
}
