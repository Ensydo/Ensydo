package com.ensydo.nativeapp.screens.bar

import android.content.Context
import org.json.JSONArray
import org.json.JSONException

/**
 * Where this device keeps what the bar's places open (the web's `ensydo:bar-slots`: on this
 * device, not synced): the values as stored, a JSON array of strings. Read and written off the
 * main thread.
 */
interface BarSlotsStore {
    fun load(): List<String>

    fun save(slots: List<String>)

    /** The places opened last on this device, newest first (the web's `ensydo:recent-lists`). */
    fun loadRecent(): List<String> = emptyList()

    fun saveRecent(recent: List<String>) {}

    /** Browse's favourite places on this device, in their order. */
    fun loadFavourites(): List<String> = emptyList()

    fun saveFavourites(favourites: List<String>) {}

    /** Keeps them in memory (a test, a preview). */
    class Memory(
        @Volatile var slots: List<String> = emptyList(),
        @Volatile var recent: List<String> = emptyList(),
        @Volatile var favourites: List<String> = emptyList(),
    ) : BarSlotsStore {
        override fun load() = slots

        override fun save(slots: List<String>) {
            this.slots = slots
        }

        override fun loadRecent() = recent

        override fun saveRecent(recent: List<String>) {
            this.recent = recent
        }

        override fun loadFavourites() = favourites

        override fun saveFavourites(favourites: List<String>) {
            this.favourites = favourites
        }
    }

    companion object {
        /** The key, as the web names it. */
        const val KEY = "bar-slots"

        /** The recent places' key, as the web names it. */
        const val RECENT_KEY = "recent-lists"

        /** The favourites' key. */
        const val FAVOURITES_KEY = "browse-favourites"

        /** The app's SharedPreferences (`ensydo`, with the device's other choices), as JSON. */
        fun prefs(context: Context): BarSlotsStore = object : BarSlotsStore {
            private val app = context.applicationContext

            // Opened on first use, which is off the main thread.
            private val prefs by lazy { app.getSharedPreferences("ensydo", Context.MODE_PRIVATE) }

            override fun load() = read(prefs.getString(KEY, null))

            override fun save(slots: List<String>) {
                prefs.edit().putString(KEY, write(slots)).apply()
            }

            override fun loadRecent() = read(prefs.getString(RECENT_KEY, null))

            override fun saveRecent(recent: List<String>) {
                prefs.edit().putString(RECENT_KEY, write(recent)).apply()
            }

            override fun loadFavourites() = read(prefs.getString(FAVOURITES_KEY, null))

            override fun saveFavourites(favourites: List<String>) {
                prefs.edit().putString(FAVOURITES_KEY, write(favourites)).apply()
            }
        }

        fun write(slots: List<String>): String = JSONArray(slots).toString()

        /** What [write] wrote; nothing for what doesn't read (the core gives the defaults then). */
        fun read(json: String?): List<String> = try {
            val a = JSONArray(json ?: return emptyList())
            List(a.length()) { a.getString(it) }
        } catch (e: JSONException) {
            emptyList()
        }
    }
}
