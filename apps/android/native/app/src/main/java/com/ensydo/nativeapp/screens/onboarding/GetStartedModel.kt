package com.ensydo.nativeapp.screens.onboarding

import androidx.compose.runtime.Immutable
import org.json.JSONArray
import org.json.JSONObject

/** A step of Get started and where it stands. */
@Immutable
data class StartStep(val id: String, val state: String) {
    /** Done or skipped: ticked off. */
    val checked: Boolean get() = state != "open"
}

/**
 * Get started (the core's `{"screen":"start",…}`, `screens/start.rs`): the steps shown and where
 * each stands, the step the card shows, and the steps done now that aren't recorded yet.
 */
@Immutable
data class StartModel(
    val steps: List<StartStep>,
    val done: Int,
    val open: Int,
    val hidden: Boolean,
    val begun: Boolean,
    val shown: Boolean,
    val card: String?,
    val fresh: List<String>,
    /** The date step's task to open (the newest open one without a date). */
    val dateTask: String?,
) {
    val total: Int get() = steps.size

    companion object {
        fun parse(json: JSONObject): StartModel {
            val steps = json.getJSONArray("steps").let { a -> List(a.length()) { i -> a.getJSONObject(i).let { StartStep(it.getString("id"), it.getString("state")) } } }
            return StartModel(
                steps = steps,
                done = json.getInt("done"),
                open = json.getInt("open"),
                hidden = json.getBoolean("hidden"),
                begun = json.getBoolean("begun"),
                shown = json.getBoolean("shown"),
                card = json.optString("card").takeIf { json.has("card") && !json.isNull("card") },
                fresh = json.optJSONArray("fresh").strings(),
                dateTask = json.optString("dateTask").takeIf { json.has("dateTask") && !json.isNull("dateTask") },
            )
        }

        private fun JSONArray?.strings(): List<String> = if (this == null) emptyList() else List(length()) { getString(it) }
    }
}

/**
 * What this phone is and has, for the core's Get started (its `StartDevice`). The steps this app
 * has a way to yet are [OFFERS]: backups and import come with their features.
 */
@Immutable
data class StartDevice(
    val local: Boolean,
    val ready: Boolean,
    val notificationsOn: Boolean,
) {
    fun key(): String = JSONObject()
        .put("screen", "start")
        .put("native", true)
        .put("local", local)
        .put("notifications", true)
        .put("offers", JSONArray(OFFERS))
        .put("ready", ready)
        .put("notificationsOn", notificationsOn)
        .toString()

    companion object {
        val OFFERS = listOf("showcase", "reminders", "date", "import")
    }
}
