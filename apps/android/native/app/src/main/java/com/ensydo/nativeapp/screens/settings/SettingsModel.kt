package com.ensydo.nativeapp.screens.settings

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import com.ensydo.nativeapp.ui.DEFAULT_DARK_BACKGROUND
import com.ensydo.nativeapp.ui.DEFAULT_LIGHT_BACKGROUND
import com.ensydo.nativeapp.ui.dates.ReminderWord
import org.json.JSONObject

/**
 * The synced settings as the core publishes them (crates/ensydo-core/src/screens/settings.rs
 * `SettingsScreen`: the record's preferences, each its fallback where the record has none). The
 * defaults here are the core's fallbacks, for before it has published (a preview, a test).
 */
@Immutable
data class SettingsModel(
    /** The sidebar's task counts (Browse's, on a phone). */
    val showCounts: Boolean = true,
    /** The sidebar's list progress (the desktop sidebar's; a phone shows none). */
    val showProgress: Boolean = false,
    /** What swiping a task right does (lib/swipe.ts SWIPE_ACTIONS' `value`). */
    val swipeRight: String = "complete",
    /** What swiping a task left does. */
    val swipeLeft: String = "select",
    /** The light theme's page colour (appearance.ts BACKGROUNDS.light). */
    val lightBackground: String = DEFAULT_LIGHT_BACKGROUND,
    /** The dark theme's page colour. */
    val darkBackground: String = DEFAULT_DARK_BACKGROUND,
    /** What a swipe can be set to, in Settings' order (the core's `swipeOptions`). */
    val swipeOptions: List<String> = emptyList(),
    /** What each direction does on a row, by the row's kind (`task`, `note`): the core's `swipes`. */
    val swipes: Map<String, RowSwipe> = emptyMap(),
    /** Told when a task in a shared list is assigned to the user. */
    val notifyAssigned: Boolean = true,
    /** Of comments on tasks the user follows. */
    val notifyComments: Boolean = true,
    /** Of tasks the user follows done. */
    val notifyCompleted: Boolean = true,
    /** Of every change by others. */
    val notifyAll: Boolean = false,
    /** A card when the user changed a task on another device. */
    val notifyOwnDevices: Boolean = true,
    /** Settings › Notifications' pickers (the core's `notify`, with its `reminderWords`). */
    val notify: NotifyChoices = NotifyChoices(),
) {
    companion object {
        fun parse(json: JSONObject): SettingsModel {
            val p = json.getJSONObject("prefs")
            return SettingsModel(
                showCounts = p.getBoolean("showCounts"),
                showProgress = p.getBoolean("showProgress"),
                swipeRight = p.getString("swipeRight"),
                swipeLeft = p.getString("swipeLeft"),
                lightBackground = p.getString("lightBackground"),
                darkBackground = p.getString("darkBackground"),
                swipeOptions = json.getJSONArray("swipeOptions").let { a -> List(a.length()) { a.getString(it) } },
                swipes = json.getJSONObject("swipes").let { o ->
                    o.keys().asSequence().associateWith { k ->
                        o.getJSONObject(k).let { RowSwipe(it.getString("right"), it.getString("left")) }
                    }
                },
                notifyAssigned = p.getBoolean("notifyAssigned"),
                notifyComments = p.getBoolean("notifyComments"),
                notifyCompleted = p.getBoolean("notifyCompleted"),
                notifyAll = p.getBoolean("notifyAll"),
                notifyOwnDevices = p.getBoolean("notifyOwnDevices"),
                notify = NotifyChoices.parse(json.getJSONObject("notify"), json.getJSONObject("reminderWords")),
            )
        }
    }
}

/**
 * Settings › Notifications' pickers as the core lists them (settings.rs `Notify`): each one's
 * choices in order and the picked one, which may be none of them (a time the record holds).
 */
@Immutable
data class NotifyChoices(
    /** The default reminder's: none, then the usual offsets before a task's time. */
    val reminders: List<ReminderChoice> = emptyList(),
    val reminder: ReminderChoice = ReminderChoice(null, null),
    /** The overdue digest's: off, then every day and on weekdays at the usual times. */
    val nudges: List<NudgeChoice> = emptyList(),
    val nudge: NudgeChoice = NudgeChoice("off", null),
    /** The streak reminder's: off (`null`), then times (`HH:mm`). */
    val streaks: List<String?> = emptyList(),
    val streak: String? = null,
) {
    companion object {
        fun parse(n: JSONObject, words: JSONObject): NotifyChoices {
            val said = words.getJSONArray("choices")
            val minutes = n.getJSONArray("reminders")
            val nudges = n.getJSONArray("nudges")
            val streaks = n.getJSONArray("streaks")
            return NotifyChoices(
                reminders = List(minutes.length()) {
                    ReminderChoice(if (minutes.isNull(it)) null else minutes.getInt(it), said.optJSONObject(it)?.let(::word))
                },
                reminder = ReminderChoice(if (n.isNull("reminder")) null else n.getInt("reminder"), words.optJSONObject("picked")?.let(::word)),
                nudges = List(nudges.length()) { nudge(nudges.getJSONObject(it)) },
                nudge = nudge(n.getJSONObject("nudge")),
                streaks = List(streaks.length()) { streaks.text(it) },
                streak = if (n.isNull("streak")) null else n.getString("streak"),
            )
        }

        private fun nudge(o: JSONObject) = NudgeChoice(o.getString("days"), if (o.isNull("time")) null else o.getString("time"))

        private fun word(w: JSONObject) = ReminderWord(w.getString("kind"), w.optInt("amount"), w.optString("unit", "minute"), if (w.isNull("time")) null else w.getString("time"))

        private fun org.json.JSONArray.text(i: Int): String? = if (isNull(i)) null else getString(i)
    }
}

/** A default reminder: minutes from a task's time (`null`: none), and how it's said. */
@Immutable
data class ReminderChoice(val minutes: Int?, val word: ReminderWord?)

/** An overdue digest: its days (`daily`, `weekdays`, `off`) and time (`HH:mm`, `null` when off). */
@Immutable
data class NudgeChoice(val days: String, val time: String?)

/** What swiping a row right and left does (a swipe action's key; `none`: nothing), as the core worked it out. */
@Immutable
data class RowSwipe(val right: String, val left: String)

/** The synced settings the core published last, for what follows them (the task rows' swipes, Browse's counts). */
val LocalSynced = staticCompositionLocalOf { SettingsModel() }
