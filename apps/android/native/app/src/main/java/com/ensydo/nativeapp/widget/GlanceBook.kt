package com.ensydo.nativeapp.widget

import android.content.Context
import android.content.SharedPreferences
import android.util.Log
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.shared.Vault
import org.json.JSONObject

/**
 * The Today widget's tasks as the core last worked them out ([GlanceModel]), kept so that the
 * widget shows them without a core: with the app closed, after a restart, offline. Sealed with the
 * Keystore (they carry titles) or not kept at all, and never without whose they are: only the
 * account signed in here has any. Kept whether or not a widget is placed, so a new one has its rows.
 */
object GlanceBook {
    private const val TAG = "EnsydoWidget"
    private const val PREFS = "ensydo-glance"
    private const val KEPT = "kept"

    /** Whose session is on this phone (a test sets its own). */
    @Volatile
    internal var signedIn: (Context) -> String? = { DeviceKeys(it).session()?.userId }

    private fun prefs(c: Context): SharedPreferences = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /**
     * Keeps [user]'s [screen] as the core made it; false when it isn't kept: another screen (still
     * loading), it couldn't be sealed, or [user] isn't signed in any more. That's checked in the
     * same lock [clear] takes, and a log-out ends the session first: nothing is kept after it.
     */
    @Synchronized
    fun save(c: Context, user: String, screen: String): Boolean {
        OffMain.check("GlanceBook.save")
        val sealed = try {
            val json = JSONObject(screen)
            GlanceModel.parse(json) ?: return false
            Vault.seal(JSONObject().put("user", user).put("glance", json).toString(), first = false)
        } catch (e: Exception) {
            // (Only the kind: a message may quote the text.)
            Log.w(TAG, "the widget's tasks couldn't be kept: ${e::class.simpleName}")
            return false
        }
        if (signedIn(c) != user) return false
        return prefs(c).edit().putString(KEPT, sealed).commit()
    }

    /** The signed-in account's; null: nobody is, nothing kept yet, or it can't be opened. */
    @Synchronized
    fun load(c: Context): GlanceModel? {
        OffMain.check("GlanceBook.load")
        val sealed = prefs(c).getString(KEPT, null) ?: return null
        return try {
            val o = JSONObject(Vault.open(sealed))
            if (o.getString("user") != signedIn(c)) null else GlanceModel.parse(o.getJSONObject("glance"))
        } catch (e: Exception) {
            Log.w(TAG, "the widget's tasks couldn't be opened: ${e::class.simpleName}")
            null
        }
    }

    /**
     * Occurrence [occ] of task [id] is written as done: its row goes from what's kept, before the
     * tap stops hiding it ([com.ensydo.nativeapp.reminders.PendingActions]). The core's next model
     * says the same; until it's here, or should it never come (a killed process), the row stays away.
     */
    @Synchronized
    fun done(c: Context, id: String, occ: String) {
        OffMain.check("GlanceBook.done")
        val sealed = prefs(c).getString(KEPT, null) ?: return
        try {
            val o = JSONObject(Vault.open(sealed))
            if (GlanceModel.drop(o.getJSONObject("glance"), id, occ)) prefs(c).edit().putString(KEPT, Vault.seal(o.toString(), first = false)).commit()
        } catch (e: Exception) {
            Log.w(TAG, "a done task's row couldn't be taken out: ${e::class.simpleName}")
        }
    }

    /** Signed out: nothing is kept. */
    @Synchronized
    fun clear(c: Context) {
        OffMain.check("GlanceBook.clear")
        prefs(c).edit().clear().commit()
    }
}
