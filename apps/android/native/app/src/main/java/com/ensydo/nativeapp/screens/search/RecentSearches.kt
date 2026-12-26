package com.ensydo.nativeapp.screens.search

import android.content.Context
import androidx.compose.runtime.Immutable
import com.ensydo.shared.Vault
import org.json.JSONArray
import org.json.JSONObject

/** A search run on this device: its chips and the words typed after them. */
@Immutable
data class RecentSearch(val chips: List<FilterOption>, val words: String)

/**
 * The tasks opened or added last on this device, newest first ([ids]), and the one opened last
 * ([lastOpen]; one added since comes before it): the web's `ensydo:recent-tasks` and
 * `ensydo:last-open-task`.
 */
@Immutable
data class RecentTasks(val ids: List<String> = emptyList(), val lastOpen: String? = null) {
    /** The web's `rememberTask`: [id] opened (or [added]) now. */
    fun with(id: String, added: Boolean = false) =
        RecentTasks((listOf(id) + ids.filter { it != id }).take(KEPT), if (added) lastOpen else id)

    companion object {
        /** How many the recent ones show, of tasks and of lists (`RECENT_TASKS`, `RECENT_LISTS`). */
        const val SHOWN = 3

        /** A few more than shown: tasks gone since are left out. */
        const val KEPT = SHOWN + 5
    }
}

/**
 * Where the recent searches and tasks are kept (the web's `recent-searches.svelte.ts`: on this device, not
 * synced). Read and written off the main thread.
 */
interface SearchStore {
    fun load(): List<RecentSearch>

    fun save(searches: List<RecentSearch>)

    fun loadTasks(): RecentTasks = RecentTasks()

    fun saveTasks(tasks: RecentTasks) = Unit

    /** Keeps nothing (a test, a preview). */
    object None : SearchStore {
        override fun load() = emptyList<RecentSearch>()

        override fun save(searches: List<RecentSearch>) = Unit
    }

    companion object {
        /** How many are kept (`RECENT_SEARCHES`). */
        const val MOST = 5

        /** The app's SharedPreferences, as JSON sealed with this phone's key: the words are what the tasks say. */
        fun prefs(context: Context): SearchStore = object : SearchStore {
            private val prefs by lazy { file(context) }

            override fun load(): List<RecentSearch> {
                // (The ones an older version kept unsealed go.)
                prefs.edit().remove(UNSEALED).apply()
                val sealed = prefs.getString(KEY, null) ?: return emptyList()
                return read(runCatching { Vault.open(sealed) }.getOrNull())
            }

            override fun save(searches: List<RecentSearch>) {
                if (searches.isEmpty()) return prefs.edit().remove(KEY).remove(UNSEALED).apply()
                val sealed = runCatching { Vault.seal(write(searches), first = false) }.getOrNull() ?: return
                prefs.edit().putString(KEY, sealed).apply()
            }

            override fun loadTasks() = readTasks(prefs.getString(TASKS_KEY, null))

            override fun saveTasks(tasks: RecentTasks) {
                if (tasks == RecentTasks()) return prefs.edit().remove(TASKS_KEY).apply()
                prefs.edit().putString(TASKS_KEY, writeTasks(tasks)).apply()
            }
        }

        /** Drops what's kept (logging out). */
        fun forget(context: Context) = file(context).edit().remove(KEY).remove(UNSEALED).remove(TASKS_KEY).apply()

        private fun file(context: Context) = context.getSharedPreferences("search", Context.MODE_PRIVATE)

        private const val KEY = "sealed"
        private const val UNSEALED = "recent"
        private const val TASKS_KEY = "recent-tasks"

        /** [tasks] as JSON. */
        fun writeTasks(tasks: RecentTasks): String =
            JSONObject().put("ids", JSONArray(tasks.ids)).put("lastOpen", tasks.lastOpen ?: JSONObject.NULL).toString()

        /** What [writeTasks] wrote; none for what doesn't read. */
        fun readTasks(json: String?): RecentTasks = try {
            val o = JSONObject(json ?: return RecentTasks())
            val ids = o.getJSONArray("ids")
            RecentTasks(List(ids.length()) { ids.getString(it) }, if (o.isNull("lastOpen")) null else o.getString("lastOpen"))
        } catch (e: org.json.JSONException) {
            RecentTasks()
        }

        /** [searches] as JSON. */
        fun write(searches: List<RecentSearch>): String = JSONArray(
            searches.map { s ->
                JSONObject()
                    .put("words", s.words)
                    .put(
                        "chips",
                        JSONArray(
                            s.chips.map { c ->
                                JSONObject().put("kind", c.kind.name).put("token", c.token).put("name", c.name).put("you", c.you)
                            },
                        ),
                    )
            },
        ).toString()

        /** What [write] wrote; nothing for what doesn't read. */
        fun read(json: String?): List<RecentSearch> = try {
            val a = JSONArray(json ?: return emptyList())
            List(a.length()) { i ->
                val s = a.getJSONObject(i)
                val chips = s.getJSONArray("chips")
                RecentSearch(
                    chips = List(chips.length()) { j ->
                        val c = chips.getJSONObject(j)
                        FilterOption(FilterKind.valueOf(c.getString("kind")), c.getString("token"), c.getString("name"), c.optBoolean("you"))
                    },
                    words = s.getString("words"),
                )
            }
        } catch (e: org.json.JSONException) {
            emptyList()
        } catch (e: IllegalArgumentException) {
            emptyList()
        }
    }
}
