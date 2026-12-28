package com.ensydo.nativeapp.plan

import androidx.compose.runtime.Immutable
import org.json.JSONArray
import org.json.JSONObject

/**
 * A message the core names for the plan (`features::plan::Said`): the web's message of that name,
 * with its `{date}` (ms, said as the web's `planDay`) or `{days}`.
 */
@Immutable
data class Said(val message: String, val date: Long? = null, val days: Int? = null) {
    companion object {
        fun parse(o: JSONObject?): Said? = o?.let {
            Said(
                it.getString("message"),
                if (it.has("date")) it.getLong("date") else null,
                if (it.has("days")) it.getInt("days") else null,
            )
        }
    }
}

/** A plan's banner (`features::plan::Notice`, the web's `plan-notices.ts`). */
@Immutable
data class PlanNotice(
    /** `plan-sync`, `plan-payment`, `plan-free-ends`, `plan-trial-ends` or `plan-shared`. */
    val key: String,
    val message: Said,
    val detail: Said,
    /** An offer's tone, else a problem's. */
    val offer: Boolean,
    /** Its button: `trial`, the free trial's offer; null: none. */
    val action: String?,
) {
    companion object {
        fun parse(o: JSONObject) = PlanNotice(
            o.getString("key"),
            Said.parse(o.getJSONObject("message"))!!,
            Said.parse(o.getJSONObject("detail"))!!,
            o.optBoolean("offer"),
            o.optString("action").ifEmpty { null },
        )
    }
}

/** The free trial's days (`TrialDays.svelte`): days left, its first day and end (ms), how far through (thousandths). */
@Immutable
data class TrialDays(val left: Int, val since: Long, val until: Long, val progress: Int)

/** Settings › Plan (`features::plan::PlanPage`, the web's `PlanSettings.svelte` where nothing is sold). */
@Immutable
data class PlanPage(
    /** The plan's state, said one after another with ` · `. */
    val status: List<Said>,
    val desc: Said?,
    val trial: TrialDays?,
    /** On the trial: what happens when it ends. */
    val after: Said?,
    /** The free trial can start: its button and the note under it. */
    val offer: Pair<Said, Said>?,
)

/** How starting the trial ended (`features::plan::TrialStart`). */
enum class TrialStart { Started, Refused, Failed }

/** What the core's plan says (`Call::Plan`): the banners and Settings › Plan; none of it without billing. */
@Immutable
data class PlanView(
    val notices: List<PlanNotice> = emptyList(),
    /** Null: the server has no billing (or hasn't said): Settings leaves Plan out. */
    val page: PlanPage? = null,
    /** The trial's start just ended so; null: none asked. */
    val trial: TrialStart? = null,
    /** A trial ended without a plan: when the server copy of the own lists goes, files and all (null once it's past). */
    val deletes: String? = null,
) {
    companion object {
        fun parse(o: JSONObject): PlanView = PlanView(
            o.optJSONArray("notices").objects().map(PlanNotice::parse),
            o.optJSONObject("page")?.let { p ->
                PlanPage(
                    p.optJSONArray("status").objects().mapNotNull(Said::parse),
                    Said.parse(p.optJSONObject("desc")),
                    p.optJSONObject("trial")?.let { t -> TrialDays(t.getInt("left"), t.getLong("since"), t.getLong("until"), t.getInt("progress")) },
                    Said.parse(p.optJSONObject("after")),
                    p.optJSONObject("offer")?.let { f -> Said.parse(f.getJSONObject("go"))!! to Said.parse(f.getJSONObject("note"))!! },
                )
            },
            when (o.optString("trial")) {
                "started" -> TrialStart.Started
                "refused" -> TrialStart.Refused
                "failed" -> TrialStart.Failed
                else -> null
            },
            (o.opt("deletes") as? String)?.ifEmpty { null },
        )

        private fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else List(length()) { getJSONObject(it) }
    }
}
