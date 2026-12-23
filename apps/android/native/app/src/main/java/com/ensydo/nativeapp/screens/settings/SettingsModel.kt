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
    /** Ask for a report when something goes wrong with diagnostics off (Settings › Privacy). */
    val askReports: Boolean = true,
    /** Send crash reports without asking. */
    val alwaysReports: Boolean = false,
    /** One-time tips show (Settings › Help). */
    val tips: Boolean = true,
    /** + was dragged into a list on one of the user's devices (the web's tip `add-drag`, seen). */
    val plusDragKnown: Boolean = false,
    /** The tips seen on any of the user's devices (the record's `tipsSeen`): the core's tips answer again when it changes. */
    val tipsSeen: Set<String> = emptySet(),
    /** Times on a 12- or 24-hour clock (Settings › General): `auto` (the phone's), `12`, `24`. */
    val timeFormat: String = "auto",
    /** Dates in numbers: `auto` (the language's order), `dmy`, `mdy`, `ymd`. */
    val dateFormat: String = "auto",
    /** The week's first day: `auto` (the region's), `mon`, `sun`. The core follows it itself. */
    val weekStart: String = "auto",
    /** Settings › Notifications' pickers (the core's `notify`, with its `reminderWords`). */
    val notify: NotifyChoices = NotifyChoices(),
    /** Settings' sections in the order of the list (the core's `sections`: sections.ts). */
    val sections: List<SettingsSection> = emptyList(),
    /** What search finds besides the sections' names (the core's `search`: search.ts ROWS). */
    val search: List<SearchEntry> = emptyList(),
    /** Every tag with its colour and open count (Settings › Tags: the core's `tags`). */
    val tags: List<TagSetting> = emptyList(),
    /** The actions a task's details can show as buttons, in the row's order (the core's `detailOptions`). */
    val detailOptions: List<String> = emptyList(),
    /**
     * The ones shown, in that order: the core's `detailShown`. Until the core has published, its
     * fallback for a record without `detailActions` (settings.rs `fallbacks`), which
     * SettingsRealCoreTest checks against the core itself.
     */
    val detailShown: List<String> = listOf("due", "checklist"),
    /** Plan mode's planning hours, Sunday first, null for a day off (the record's `planHours`). */
    val planHours: List<PlanDay?> = PlanHours.DEFAULT,
    /** The user's own name (Settings › Profile: the core's `profile`), empty for none; null: their profile isn't on this device yet. */
    val profileName: String? = null,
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
                tips = p.getBoolean("tips"),
                plusDragKnown = p.optJSONObject("tipsSeen")?.optString("add-drag").orEmpty().isNotEmpty(),
                tipsSeen = p.optJSONObject("tipsSeen")?.keys()?.asSequence()?.toSet().orEmpty(),
                askReports = p.getBoolean("askReports"),
                alwaysReports = p.getBoolean("alwaysReports"),
                timeFormat = json.optString("timeFormat", "auto"),
                dateFormat = json.optString("dateFormat", "auto"),
                weekStart = json.optString("weekStart", "auto"),
                notify = NotifyChoices.parse(json.getJSONObject("notify"), json.getJSONObject("reminderWords")),
                sections = json.getJSONArray("sections").let { a ->
                    List(a.length()) { a.getJSONObject(it).let { o -> SettingsSection(o.getString("id"), if (o.isNull("group")) null else o.getString("group")) } }
                },
                search = json.getJSONArray("search").let { a ->
                    List(a.length()) { a.getJSONObject(it).let { o -> SearchEntry(o.getString("section"), o.getString("label"), o.getString("words")) } }
                },
                tags = parseTagSettings(json),
                planHours = PlanHours.parse(p.optJSONArray("planHours")),
                profileName = json.optJSONObject("profile")?.let { if (it.isNull("name")) null else it.getString("name") },
                detailOptions = json.optJSONArray("detailOptions").let { a -> if (a == null) emptyList() else List(a.length()) { a.getString(it) } },
                detailShown = json.getJSONArray("detailShown").let { a -> List(a.length()) { a.getString(it) } },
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

/** A section of Settings: its id (the web's, section-ids.ts) and the group it's listed under (`null`: the card on top). */
@Immutable
data class SettingsSection(val id: String, val group: String?)

/** A setting search finds: its section's id, its label's message name, and more words for it. */
@Immutable
data class SearchEntry(val page: String, val label: String, val words: String)

/** A search hit: the section it opens, what the result says (a setting's label or a section's name), and whether it's a setting. */
@Immutable
data class SettingsHit(val page: String, val title: String, val setting: Boolean)

/**
 * What searching Settings found (the core's `{"screen":"settingsSearch"}`, settings.rs
 * `search`): the settings, then the sections, for [query] (as sent, so "nothing matches" waits
 * for its own answer).
 */
@Immutable
data class SettingsHits(val query: String, val hits: List<SettingsHit>) {
    companion object {
        fun parse(json: JSONObject): SettingsHits {
            val hits = json.getJSONArray("hits")
            return SettingsHits(
                query = json.getString("query"),
                hits = List(hits.length()) {
                    hits.getJSONObject(it).let { o -> SettingsHit(o.getString("section"), o.getString("title"), o.getBoolean("setting")) }
                },
            )
        }

        /**
         * The core's key for [query] with the app's words: each setting's label ([labels], by its
         * message name) and each section's name and description ([sections], by id). Built off the
         * main thread.
         */
        fun key(query: String, labels: Map<String, String>, sections: Map<String, SectionWords>): String {
            val l = JSONObject()
            for ((name, label) in labels) l.put(name, label)
            val s = JSONObject()
            for ((id, w) in sections) s.put(id, JSONObject().put("label", w.label).put("desc", w.desc))
            return JSONObject().put("screen", "settingsSearch").put("query", query).put("labels", l).put("sections", s).toString()
        }
    }
}

/** A section's words in the app's language, for search: its name and description (empty: none). */
@Immutable
data class SectionWords(val label: String, val desc: String)

/** What swiping a row right and left does (a swipe action's key; `none`: nothing), as the core worked it out. */
@Immutable
data class RowSwipe(val right: String, val left: String)

/** The synced settings the core published last, for what follows them (the task rows' swipes, Browse's counts, the time and date formats). */
val LocalSynced = staticCompositionLocalOf { SettingsModel() }
