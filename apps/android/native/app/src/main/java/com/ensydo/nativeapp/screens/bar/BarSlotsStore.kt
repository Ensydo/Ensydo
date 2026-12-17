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

    /** Keeps them in memory (a test, a preview). */
    class Memory(@Volatile var slots: List<String> = emptyList()) : BarSlotsStore {
        override fun load() = slots

        override fun save(slots: List<String>) {
            this.slots = slots
        }
    }

    companion object {
        /** The key, as the web names it. */
        const val KEY = "bar-slots"

        /** The app's SharedPreferences (`ensydo`, with the device's other choices), as JSON. */
        fun prefs(context: Context): BarSlotsStore = object : BarSlotsStore {
            private val app = context.applicationContext

            // Opened on first use, which is off the main thread.
            private val prefs by lazy { app.getSharedPreferences("ensydo", Context.MODE_PRIVATE) }

            override fun load() = read(prefs.getString(KEY, null))

            override fun save(slots: List<String>) {
                prefs.edit().putString(KEY, write(slots)).apply()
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
