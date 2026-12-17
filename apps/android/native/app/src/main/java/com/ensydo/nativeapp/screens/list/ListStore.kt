package com.ensydo.nativeapp.screens.list

import android.content.Context
import org.json.JSONException
import org.json.JSONObject

/**
 * What the device keeps per list: its [ListLook] (the web's `ensydo:list-looks`) and which
 * sections are folded (`lists.collapsed`). Both read and write disk: never call these on the
 * main thread.
 */
interface ListStore {
    fun look(listId: String): ListLook
    fun saveLook(listId: String, look: ListLook)
    fun folded(): Set<String>
    fun saveFolded(keys: Set<String>)
}

/** [ListStore] in the app's SharedPreferences: one JSON string per list, and the folded keys. */
class PrefsListStore(context: Context) : ListStore {
    private val app = context.applicationContext

    // Opened on first use, which is off the main thread (the view model's background scope).
    private val prefs by lazy { app.getSharedPreferences("list-looks", Context.MODE_PRIVATE) }

    override fun look(listId: String): ListLook {
        val s = prefs.getString(LOOK + listId, null) ?: return ListLook()
        return try {
            ListLook.fromJson(JSONObject(s))
        } catch (_: JSONException) {
            ListLook()
        }
    }

    override fun saveLook(listId: String, look: ListLook) {
        prefs.edit().putString(LOOK + listId, look.toJson(keep = true).toString()).apply()
    }

    override fun folded(): Set<String> = prefs.getStringSet(FOLDED, null)?.toSet().orEmpty()

    override fun saveFolded(keys: Set<String>) {
        prefs.edit().putStringSet(FOLDED, keys.toSet()).apply()
    }

    private companion object {
        const val LOOK = "look:"
        const val FOLDED = "folded"
    }
}
