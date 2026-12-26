package com.ensydo.nativeapp.reminders

import android.content.Intent
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * A notification tapped is seen, as one swiped away is, so other devices drop theirs (the web's
 * `notificationclick`). The tap only opens the app: what it saw rides on its intent, and the
 * app's core writes it once it's unlocked, never a core of its own the app's start would wait for.
 */
object TapSeen {
    private const val IDS = "com.ensydo.nativeapp.SEEN_IDS"
    private const val AT = "com.ensydo.nativeapp.SEEN_AT"
    private const val TOLD = "com.ensydo.nativeapp.SEEN_TOLD"

    /** On [i], what a tap opens: the reminders of [ids], due at [at]. */
    fun reminders(i: Intent, ids: List<String>, at: Long): Intent = i.putExtra(IDS, ids.toTypedArray()).putExtra(AT, at)

    /** On [i], what a tap opens: others' news, [told] being where its events are (the core's `Told`s). */
    fun news(i: Intent, told: JSONArray): Intent = i.putExtra(TOLD, told.toString())

    /**
     * The core's event for what a tap on a notification saw, taken off [intent] (not again when
     * the activity is made anew); null: nothing, or handed over again by Recents.
     */
    fun take(intent: Intent?, now: Long): JSONObject? {
        if (intent == null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return null
        val ids = intent.getStringArrayExtra(IDS).orEmpty()
        val at = intent.getLongExtra(AT, 0L)
        val told = intent.getStringExtra(TOLD)
        for (extra in listOf(IDS, AT, TOLD)) intent.removeExtra(extra)
        return when {
            ids.isNotEmpty() -> remindersSeen(ids.toList(), at, now)
            told != null -> try {
                newsSeen(JSONArray(told), now)
            } catch (_: JSONException) {
                null
            }
            else -> null
        }
    }

    /** The core's `seen` of the reminders of [ids], due at [at]. */
    internal fun remindersSeen(ids: List<String>, at: Long, now: Long): JSONObject =
        JSONObject().put("feature", "reminder").put("event", "seen").put("now", now).put("ids", JSONArray(ids)).put("at", at)

    /** The core's `seen` of others' news at [told]. */
    // @feature:updates.shared-notices
    internal fun newsSeen(told: JSONArray, now: Long): JSONObject =
        JSONObject().put("feature", "updates").put("event", "seen").put("now", now).put("told", told)
}
