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
 * Where the recent searches are kept (the web's `recent-searches.svelte.ts`: on this device, not
 * synced). Read and written off the main thread.
 */
interface SearchStore {
    fun load(): List<RecentSearch>

    fun save(searches: List<RecentSearch>)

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
                if (searches.isEmpty()) return forget(context)
                val sealed = runCatching { Vault.seal(write(searches)) }.getOrNull() ?: return
                prefs.edit().putString(KEY, sealed).apply()
            }
        }

        /** Drops what's kept (logging out). */
        fun forget(context: Context) = file(context).edit().remove(KEY).remove(UNSEALED).apply()

        private fun file(context: Context) = context.getSharedPreferences("search", Context.MODE_PRIVATE)

        private const val KEY = "sealed"
        private const val UNSEALED = "recent"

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
