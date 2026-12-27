package com.ensydo.nativeapp.movein

import android.content.Context
import android.util.Base64
import com.ensydo.nativeapp.AppId
import com.ensydo.nativeapp.backup.BackupFolder
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.rust
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.list.ViewConfig
import com.ensydo.nativeapp.screens.search.RecentSearch
import com.ensydo.nativeapp.screens.search.RecentTasks
import com.ensydo.nativeapp.screens.search.SearchStore
import com.ensydo.nativeapp.screens.smart.SmartView
import com.ensydo.nativeapp.screens.smart.kept
import com.ensydo.nativeapp.ui.LanguageChoice
import com.ensydo.nativeapp.ui.LanguageStore
import com.ensydo.nativeapp.ui.ThemeChoice
import com.ensydo.nativeapp.ui.account.RecoveryUnsaved
import java.io.IOException
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener
import uniffi.ensydo_core_uniffi.MoveIn
import uniffi.ensydo_core_uniffi.MovedDraft

/**
 * This device's settings of the old app (its `localStorage`, and the few its Android side kept),
 * put where the native app reads them. [plan] says what goes where; the rest writes it. A value
 * that doesn't read is left out: the setting starts at its default. Writing it all again is the
 * same, so a move cut short does.
 */
internal class OldSettings(context: Context, private val local: JSONObject) {
    private val app = context.applicationContext

    private val planned by lazy {
        fun old(name: String) = app.getSharedPreferences(name, Context.MODE_PRIVATE).all
        plan(local, old(OLD_NATIVE), old(OLD_BACKUP), old(OLD_PUSH)) {
            Base64.encodeToString(DeviceKeys.random32(), Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
        }
    }

    /** What's the device's whoever signs in: how the app looks, its language, and whose recovery key was never saved. */
    fun looks() {
        write(mapOf(APPEARANCE to planned.prefs[APPEARANCE].orEmpty()))
        write(mapOf(ENSYDO to planned.prefs[ENSYDO].orEmpty().filterKeys { it.startsWith(RecoveryUnsaved.KEY) }), fill = true)
    }

    /** All of it that's kept in preferences. [fill]: the app was in use meanwhile, and what was chosen there stays. */
    fun keep(fill: Boolean = false) {
        // (Sealed by its own store; the commit of its file below waits for it.)
        val store = SearchStore.prefs(app)
        if (planned.searches.isNotEmpty() && !(fill && store.load().isNotEmpty())) {
            store.save(planned.searches)
            if (store.load() != planned.searches) throw IOException("can't keep the searches")
            if (!app.getSharedPreferences("search", Context.MODE_PRIVATE).edit().commit()) throw IOException("can't keep the searches")
        }
        write(planned.prefs, fill)
    }

    /** The core's meta values, into the store being filled; how much couldn't be taken. */
    fun metas(into: MoveIn): Long {
        // The feedback counts as one: what this app made of it since the last move stands.
        for (key in listOf(FEEDBACK, FEEDBACK_KEY)) {
            when (planned.metas[key]?.let { value -> rust { into.draft(key, value) } }) {
                MovedDraft.OTHER -> return planned.unsent + planned.sendable
                MovedDraft.HAD -> return planned.unsent
                MovedDraft.TAKEN, null -> Unit
            }
        }
        val rest = planned.metas - setOf(FEEDBACK, FEEDBACK_KEY)
        if (rest.isEmpty()) return planned.unsent
        val page = JSONArray(rest.map { (key, value) -> JSONObject().put("key", key).put("value", value) }).toString()
        return planned.unsent + rust { into.meta(page) }.unreadable.toLong()
    }

    /** How much of it was still to be sent, where there's no store to keep it in. */
    val unsent: Long get() = planned.unsent + planned.sendable

    private fun write(files: Map<String, Map<String, Any>>, fill: Boolean = false) {
        for ((file, values) in files) {
            if (values.isEmpty()) continue
            val prefs = app.getSharedPreferences(file, Context.MODE_PRIVATE)
            val edit = prefs.edit()
            for ((key, value) in values) {
                if (fill && prefs.contains(key)) continue
                when (value) {
                    is String -> edit.putString(key, value)
                    is Boolean -> edit.putBoolean(key, value)
                    is Int -> edit.putInt(key, value)
                    is Long -> edit.putLong(key, value)
                    is Float -> edit.putFloat(key, value)
                    is Set<*> -> edit.putStringSet(key, value.filterIsInstance<String>().toSet())
                }
            }
            if (!edit.commit()) throw IOException("can't keep a setting")
        }
        // Both were set before the app was first in use ([looks]).
        if (fill) return
        // The system's copy of the theme (its splash), as a choice in Settings makes it.
        (files[APPEARANCE]?.get("ensydo:theme") as? String)?.let { ThemeChoice.apply(app, it) }
        // Android keeps the language itself (before 13, its store does).
        planned.language?.let { LanguageStore.of(app).set(it) }
    }

    /** What to write: preferences by file, the core's metas, and what goes through a store of its own. */
    class Plan(
        val prefs: Map<String, Map<String, Any>>,
        val metas: Map<String, String>,
        val language: LanguageChoice?,
        val searches: List<RecentSearch>,
        /** Feedback still waiting to be sent that couldn't be taken. */
        val unsent: Long,
        /** What could: it's in [metas]. */
        val sendable: Long = 0,
    )

    companion object {
        /** The old app's native preferences. */
        const val OLD_NATIVE = "ensydo-native"

        /** Its daily backup's folder, and its choice of instant sync. */
        const val OLD_BACKUP = "backup"
        const val OLD_PUSH = "ensydo-push"
        private const val APPEARANCE = "appearance"
        private const val ENSYDO = "ensydo"
        private const val RECOVERY_UNSAVED = "ensydo:recovery-unsaved:"

        // The core's meta values of the feedback: its threads and what waits to be sent, and the key replies are read with.
        private const val FEEDBACK = "feedbackThreads"
        private const val FEEDBACK_KEY = "feedbackKey"

        /** Views that aren't a list (the web's `SPECIAL`, workspace/views.ts). */
        private val SPECIAL = setOf(
            "today", "upcoming", "anytime", "someday", "habits", "calendar", "updates", "reminders", "assigned", "activity",
            "drafts", "completed", "wontdo", "archive", "trash", "start", "notes", "settings", "search",
        )
        private val BEATS = setOf("add", "open", "when", "more", "finish", "routines", "calendar")
        private val TIME = Regex("([01]\\d|2[0-3]):[0-5]\\d")
        private val GROUP = Regex("([^:]+):([^:]+):(.+)")

        /**
         * [local] is the old `localStorage`; [old], [backup] and [push] are its native preferences,
         * its backup folder's and instant sync's; [newKey] makes a feedback reply key.
         */
        fun plan(
            local: JSONObject,
            old: Map<String, *>,
            backup: Map<String, *> = emptyMap<String, Any>(),
            push: Map<String, *> = emptyMap<String, Any>(),
            newKey: () -> String,
        ): Plan = Planner(local, old, backup, push, newKey).plan()

        private class Planner(
            private val local: JSONObject,
            private val old: Map<String, *>,
            private val backup: Map<String, *>,
            private val push: Map<String, *>,
            private val newKey: () -> String,
        ) {
            private val prefs = LinkedHashMap<String, LinkedHashMap<String, Any>>()
            private val metas = LinkedHashMap<String, String>()
            private var unsent = 0L
            private var sendable = 0L

            fun plan(): Plan {
                appearance()
                listLooks()
                smartLooks()
                device()
                backupFolder()
                reminders()
                screens()
                usage()
                tips()
                guide()
                feedback()
                val language = LanguageChoice.entries.firstOrNull { it.tag != null && it.tag == raw("language") }
                val searches = strings("recent-searches").filter { it.isNotBlank() }.take(SearchStore.MOST).map { RecentSearch(emptyList(), it) }
                return Plan(prefs, metas, language, searches, unsent, sendable)
            }

            private fun put(file: String, key: String, value: Any?) {
                if (value != null) prefs.getOrPut(file) { LinkedHashMap() }[key] = value
            }

            /** A value kept as it is, not as JSON. [key] without `ensydo:`. */
            private fun raw(key: String): String? = local.opt("ensydo:$key") as? String

            private fun json(key: String): Any? = raw(key)?.let(::parse)

            private fun obj(key: String) = json(key) as? JSONObject

            private fun text(key: String) = json(key) as? String

            private fun flag(key: String) = json(key) as? Boolean

            private fun whole(key: String) = (json(key) as? Number)?.toInt()

            private fun strings(key: String): List<String> = texts(json(key) as? JSONArray)

            private fun appearance() {
                put(APPEARANCE, "ensydo:theme", raw("theme")?.takeIf { it == "light" || it == "dark" })
                for (key in listOf("density", "text-size", "animations", "light-bg", "dark-bg")) put(APPEARANCE, "ensydo:$key", text(key))
                put(APPEARANCE, "ensydo:notes-view", flag("notes-view"))
            }

            private fun listLooks() {
                // Completed tasks in a section, as the whole device once had it: lists that never chose.
                val section = flag("done-section") == true
                val looks = obj("list-looks")
                for (id in looks?.keys()?.asSequence().orEmpty()) {
                    if (id.startsWith("view:")) continue
                    var look = look(looks?.optJSONObject(id) ?: continue)
                    if (section && look.doneSection == null) look = look.copy(doneSection = true)
                    if (!look.isEmpty) put("list-looks", "look:$id", look.toJson(keep = true).toString())
                }
                put("list-looks", "default-view", ViewConfig.fromJson(obj("list-defaults")?.optJSONObject("view"))?.toJson()?.toString())
                put("list-looks", "default-column-w", whole("board-column-w")?.coerceIn(200, 640))
                val folded = strings("collapsed-sections").mapNotNull { key ->
                    when {
                        ':' !in key || key.startsWith("habits:") || key.startsWith("schedule:") -> key
                        // Its tasks completed on a day: they don't fold here.
                        key.startsWith("completed:") -> null
                        // A view's groups ("today:due:overdue") fold by the web's keys; of a list, the
                        // web folds each grouping's pinned tasks by itself, the phone them as one.
                        else -> GROUP.matchEntire(key)?.let { m ->
                            val (page, _, group) = m.destructured
                            if (group == "pinned" && SmartView.entries.none { it.id == page }) "$page:pinned" else key
                        }
                    }
                }.toSet()
                if (folded.isNotEmpty()) put("list-looks", "folded", folded)
            }

            /** A look as the web wrote it, without what only a desktop has. */
            private fun look(o: JSONObject): ListLook = ListLook.fromJson(o).copy(defaultView = null, defaultColumnWidth = null)

            /**
             * A view's options as the web stores them: before `v: 2` all of them, from it on only what
             * was picked (6zRmgfRH). Those become the core's `picked` bits; what wasn't picked gets a
             * stand-in the core replaces with the view's default.
             */
            private fun webConfig(o: JSONObject?): ViewConfig? {
                if (o == null || o.optInt("v") != 2) return ViewConfig.fromJson(o)
                val c = JSONObject(o.toString())
                var picked = 0
                for ((key, bit, stand) in listOf(Triple("group", ViewConfig.GROUP, "none"), Triple("sort", ViewConfig.SORT, "manual"), Triple("dir", ViewConfig.DIR, "asc"))) {
                    if (c.optString(key).isNotEmpty()) picked = picked or bit else c.put(key, stand)
                }
                return ViewConfig.fromJson(c.put("picked", picked))
            }

            private fun smartLooks() {
                val looks = obj("list-looks")
                val configs = obj("view-config")
                val done = obj("view-done")
                for (view in SmartView.entries) {
                    val own = looks?.optJSONObject("view:${view.id}")
                    val config = webConfig(configs?.optJSONObject(view.id))
                    var chosen = done?.optJSONObject(view.id)
                    // Anytime's Completed starts as the old device-wide switch had it.
                    if (chosen == null && view == SmartView.Anytime) flag("show-done")?.let { chosen = JSONObject().put("showDone", it) }
                    if (own == null && config == null && chosen == null) continue
                    val base = own?.let(::look) ?: ListLook()
                    val look = base.kept().copy(
                        view = config,
                        showDone = chosen?.opt("showDone") as? Boolean,
                        doneSection = chosen?.opt("doneSection") as? Boolean ?: true,
                    )
                    put("smart-looks", view.id, look.toJson(keep = true).toString())
                }
                for (key in done?.keys()?.asSequence().orEmpty()) {
                    if (!key.startsWith("tag:") && !key.startsWith("filter:")) continue
                    val entry = done?.optJSONObject(key) ?: continue
                    val o = JSONObject()
                    (entry.opt("showDone") as? Boolean)?.let { o.put("showDone", it) }
                    (entry.opt("doneSection") as? Boolean)?.let { o.put("doneSection", it) }
                    if (o.length() > 0) put("view-done", key, o.toString())
                }
            }

            /** The "ensydo" preferences and the small files beside them. */
            private fun device() {
                for (key in listOf("bar-slots", "recent-lists")) {
                    put("ensydo", key, (json(key) as? JSONArray)?.let { JSONArray(texts(it)).toString() })
                }
                put("ensydo", "browse-favourites", (json("browse-row") as? JSONArray)?.let { JSONArray(texts(it)).toString() })
                put("ensydo", "lastView", raw("view")?.takeIf { it.isNotEmpty() })
                put("ensydo", "lastSpace", raw("view")?.takeIf { it.isNotEmpty() && ':' !in it && it !in SPECIAL })
                put("ensydo", "add-demo", raw("add-demo")?.let { if (it == "done") -1 else it.toIntOrNull()?.takeIf { n -> n >= 0 } })
                put("ensydo", "pull-peeks", raw("pull-peeks")?.toIntOrNull()?.takeIf { it >= 0 })
                for (kind in listOf("start", "deadline")) put("ensydo", "lastTime:$kind", raw("last-time:$kind")?.takeIf(TIME::matches))
                put("times", "reminder", raw("last-time:reminder")?.takeIf(TIME::matches))
                val devices = obj("login-devices")
                for (email in devices?.keys()?.asSequence().orEmpty()) put("ensydo", "device:$email", devices?.opt(email) as? String)
                // Start syncing's "Later" on the recovery key: Settings goes on asking (RecoveryUnsaved).
                val unsaved = local.keys().asSequence().filter { it.startsWith(RECOVERY_UNSAVED) && it.length > RECOVERY_UNSAVED.length }
                for (key in unsaved) put(ENSYDO, RecoveryUnsaved.KEY + key.removePrefix(RECOVERY_UNSAVED), true)
                put("ensydo", "backupFiles", raw("backup-files")?.let { it != "0" })
                put("ensydo-notify", "asked", raw("reminders-asked")?.let { true })
                put("ensydo-notify", "off", raw("reminders-off")?.takeIf { it == "1" }?.let { true })
                put("ensydo-start", "backup-later", raw("backup-later")?.toLongOrNull())
                put("ensydo-start", "backup-net", raw("backup-net")?.let { true })
                put("ensydo-start", "local-since", raw("local-since")?.toLongOrNull()?.takeIf { it > 0 })
                put("developer", "shown", flag("dev-settings"))
                put("ensydo-quick-add", "on", old["quickAddNotification"] as? Boolean)
                put("ensydo-quick-add", "kept", old["quickAddKept"] as? Boolean)
                put("ensydo-quick-add", "hides", old["quickAddHides"] as? Boolean)
            }

            /**
             * The daily backup's folder goes on: Android's permission for it is the app's, so it's held
             * still. When the last one was made comes along, and which files there are this install's,
             * so they go as new ones are written. The old app didn't note whether the one before the
             * last was complete: with something missing in the last, that one is left out, so nothing
             * here ever deletes it. Files it doesn't call finished were cut off.
             */
            // @feature:backup.auto-folder
            private fun backupFolder() {
                val tree = (backup["tree"] as? String)?.takeIf { it.isNotEmpty() } ?: return
                val owner = (obj("me") ?: obj("local-left"))?.opt("id") as? String ?: return
                val file = BackupFolder.prefsName(AppId.CAPACITOR)
                put(file, "tree", tree)
                put(file, "owner", owner)
                val files = (backup["made:$owner"] as? Set<*>).orEmpty().filterIsInstance<String>()
                val last = obj("backup-last") ?: return
                val finished = last.optJSONArray("ids")?.let { a -> List(a.length()) { a.optString(it) } }.orEmpty()
                // (Another profile's, or none finished: then nothing is known of the files.)
                if (finished.isEmpty() || finished.any { it !in files }) return
                val whole = last.optInt("missing", 1) == 0
                val made = JSONArray()
                fun made(id: String, written: Boolean, complete: Boolean) =
                    made.put(JSONObject().put("id", id).put("at", 0L).put("written", written).put("complete", complete))
                // In the order they were made.
                for (id in files) if (id !in finished) made(id, written = false, complete = false)
                if (whole) finished.drop(1).asReversed().forEach { made(it, written = true, complete = false) }
                made(finished.first(), written = true, complete = whole)
                put(file, "made:$owner", made.toString())
                val at = last.optLong("at")
                if (at > 0) {
                    put(
                        file,
                        "last",
                        JSONObject().put("at", at).put("bytes", last.optLong("bytes")).put("missing", last.optInt("missing")).put("ids", JSONArray(finished)).toString(),
                    )
                }
            }

            /**
             * What the shared scheduler ([com.ensydo.shared.Alarms]) kept, in the same words: a reminder
             * that came due during the update still shows, and none shows again. And how changes reach
             * the phone at once (Wake.kt), which has the same choices.
             */
            private fun reminders() {
                put("ensydo-alarms", "since", (old["since"] as? Long)?.takeIf { it > 0 })
                put("ensydo-alarms", "sinceLocal", (old["sinceLocal"] as? String)?.takeIf { it.isNotEmpty() })
                put("ensydo-alarms", "shown", (old["shown"] as? Set<*>)?.filterIsInstance<String>()?.toSet()?.takeIf { it.isNotEmpty() })
                put("ensydo-wake", "choice", (push["choice"] as? String)?.takeIf { it.isNotEmpty() })
            }

            /** What single screens keep. */
            private fun screens() {
                if (raw("reminders-kinds") != null) {
                    put("reminders-page", "kinds", strings("reminders-kinds").filter { it == "task" || it == "repeat" || it == "habit" }.toSet())
                }
                val ids = strings("recent-tasks").take(RecentTasks.KEPT)
                val tasks = RecentTasks(ids, text("last-open-task"))
                if (tasks != RecentTasks()) put("search", "recent-tasks", SearchStore.writeTasks(tasks))
                put("calendar", "range", text("calendar-phone-range")?.takeIf { it in setOf("schedule", "day", "3day", "week", "month") })
                put("calendar", "zoom", (json("calendar-phone-zoom") as? Number)?.toFloat()?.takeIf { it > 0f })
                put("routines", "view", text("habits-view-phone"))
                put("routines", "days", json("routines-days")?.takeIf { it is String || it is Number }?.toString())
                for ((from, to) in listOf("habits-solo" to "solo", "habit-kinds-hidden" to "kindsHidden")) {
                    if (raw(from) != null) put("routines", to, strings(from).joinToString(","))
                }
                put("routines", "todayOnly", flag("habits-today-only"))
                put("routines", "by", text("routines-group-by")?.takeIf { it == "category" || it == "list" })
                put("routines", "descriptions", flag("routines-descriptions"))
                // The web's sidebar folds areas by their key, and its saved filters.
                val areas = strings("sidebar-folded").filter { it != "filters" }.map { "area:$it" }
                if (areas.isNotEmpty()) put("routines", "folded", areas.joinToString(","))
                val groups = strings("habit-categories-folded")
                if (groups.isNotEmpty()) put("routines", "groups-folded", groups.joinToString(","))
                put("icons", "emoji-skin", whole("emoji-skin")?.takeIf { it >= 0 })
                for (key in listOf("recent-emojis", "recent-icons")) {
                    val used = obj(key) ?: continue
                    val lines = used.keys().asSequence().mapNotNull { name ->
                        val use = used.optJSONObject(name) ?: return@mapNotNull null
                        val uses = (use.opt("uses") as? Number)?.toInt() ?: return@mapNotNull null
                        val last = (use.opt("lastUsage") as? Number)?.toLong() ?: return@mapNotNull null
                        "$name\t$uses\t$last".takeIf { '\t' !in name && '\n' !in name }
                    }.joinToString("\n")
                    if (lines.isNotEmpty()) put("icons", key, lines)
                }
                // Where it was explained ("device", "service:<name>", "phone"; `1` didn't say).
                put(
                    "ensydo.voice",
                    "explained-where",
                    when (raw("voice-explained")?.substringBefore(':')) {
                        "device" -> "Device"
                        "service" -> "Service"
                        "phone" -> "Phone"
                        else -> null
                    },
                )
            }

            private fun usage() {
                val choice = when (raw("usage-share")) {
                    "yes" -> true
                    "no" -> false
                    else -> null
                }
                val o = JSONObject()
                choice?.let { o.put("choice", it) }
                if (choice != false) {
                    raw("usage-device")?.takeIf { it.isNotEmpty() }?.let { o.put("device", it) }
                    obj("usage-days")?.let { days ->
                        val kept = JSONObject()
                        for (day in days.keys()) (days.opt(day) as? JSONArray)?.let { kept.put(day, JSONArray(texts(it))) }
                        o.put("days", kept)
                    }
                }
                raw("usage-since")?.takeIf { it.isNotEmpty() }?.let { o.put("since", it) }
                if (o.length() > 0) metas["usageStats"] = o.toString()
            }

            private fun tips() {
                val o = JSONObject()
                whole("tip-starts")?.takeIf { it >= 0 }?.let { o.put("starts", it) }
                (json("tip-last") as? Number)?.let { o.put("last", it.toLong()) }
                for ((from, to) in listOf("tip-counts" to "counts", "tip-snoozes" to "snoozes")) {
                    val counted = obj(from) ?: continue
                    val kept = JSONObject()
                    for (id in counted.keys()) (counted.opt(id) as? Number)?.toInt()?.takeIf { it >= 0 }?.let { kept.put(id, it) }
                    o.put(to, kept)
                }
                if (o.length() > 0) metas["tips"] = o.toString()
            }

            private fun guide() {
                val s = obj("guide-beat") ?: return
                val beat = (s.opt("beat") as? String)?.takeIf { it in BEATS } ?: return
                val o = JSONObject().put("beat", beat)
                (s.opt("taskId") as? String)?.let { o.put("taskId", it) }
                (s.opt("again") as? Boolean)?.let { o.put("again", it) }
                (s.opt("lost") as? String)?.let { o.put("lost", it) }
                metas["guide"] = o.toString()
            }

            /** The threads as they are; what waits to be sent, as the core keeps it: its request, the picture apart. */
            private fun feedback() {
                var key = text("feedback-key")?.takeIf { it.isNotEmpty() }
                val outbox = JSONArray()
                val failed = mutableSetOf<String>()
                raw("feedback-outbox")?.let { stored ->
                    val waiting = parse(stored) as? JSONArray
                    if (waiting == null) {
                        unsent++
                        return@let
                    }
                    for (i in 0 until waiting.length()) {
                        val o = waiting.optJSONObject(i)
                        val kind = o?.opt("kind")
                        val id = o?.opt(if (kind == "thread") "id" else "messageId") as? String
                        val thread = o?.opt("thread") as? String
                        val words = o?.opt("text") as? String
                        if (o == null || id == null || words == null || (kind != "thread" && (kind != "answer" || thread == null))) {
                            unsent++
                            if (id != null) failed += id
                            continue
                        }
                        // (Made at the first try to send, which may not have happened.)
                        val reply = key ?: newKey().also { key = it }
                        val body = JSONObject().put("key", reply).put("text", words)
                        val fields = if (kind == "thread") listOf("id", "locale", "mode", "device", "email", "error") else listOf("messageId", "error")
                        for (field in fields) o.opt(field)?.let { body.put(field, it) }
                        val out = JSONObject().put("id", id).put("body", body)
                        if (kind == "answer") out.put("thread", thread)
                        o.optJSONObject("screenshot")?.let {
                            out.put("screenshot", true)
                            metas["feedbackShot:$id"] = it.toString()
                        }
                        outbox.put(out)
                        sendable++
                    }
                }
                key?.let { metas[FEEDBACK_KEY] = it }

                val threads = JSONArray()
                for (t in objects(json("feedback-threads") as? JSONArray)) {
                    val id = t.opt("id") as? String ?: continue
                    val messages = JSONArray()
                    for (m in objects(t.optJSONArray("messages"))) {
                        val message = JSONObject()
                        for (field in listOf("id", "text", "at")) message.put(field, m.opt(field) as? String ?: "")
                        for (field in listOf("team", "waiting", "failed", "screenshot", "error")) message.put(field, m.opt(field) == true)
                        // One that couldn't be taken will never go: kept as not sent.
                        if (message.getString("id") in failed) message.put("waiting", false).put("failed", true)
                        messages.put(message)
                    }
                    val thread = JSONObject().put("id", id).put("messages", messages)
                    thread.put("status", if (id in failed) "failed" else t.opt("status") as? String ?: "")
                    thread.put("createdAt", t.opt("createdAt") as? String ?: "")
                    (t.opt("fixedIn") as? String)?.let { thread.put("fixedIn", it) }
                    threads.put(thread)
                }
                val seen = JSONObject()
                obj("feedback-seen")?.let { o -> for (id in o.keys()) (o.opt(id) as? String)?.let { seen.put(id, it) } }
                val asked = (json("feedback-asked") as? Number)?.toLong()
                if (threads.length() == 0 && outbox.length() == 0 && seen.length() == 0 && asked == null) return
                metas[FEEDBACK] =
                    JSONObject().put("threads", threads).put("outbox", outbox).put("seen", seen).put("asked", asked ?: 0L).toString()
            }

            private fun parse(json: String): Any? = try {
                JSONTokener(json).nextValue()
            } catch (_: JSONException) {
                null
            }

            private fun texts(a: JSONArray?): List<String> = if (a == null) emptyList() else (0 until a.length()).mapNotNull { a.opt(it) as? String }

            private fun objects(a: JSONArray?): List<JSONObject> = if (a == null) emptyList() else (0 until a.length()).mapNotNull { a.optJSONObject(it) }
        }
    }
}
