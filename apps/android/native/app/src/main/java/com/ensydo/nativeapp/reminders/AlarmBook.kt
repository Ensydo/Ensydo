package com.ensydo.nativeapp.reminders

import android.content.Context
import android.content.SharedPreferences
import android.util.Log
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.shared.Vault
import org.json.JSONException
import org.json.JSONObject

/**
 * The alarms as the core last worked them out, kept so they fire without the app: after a
 * restart, an update or a clock change the receiver arms from here, with no core. Sealed with
 * the Keystore (they carry titles), never kept in the clear. The scheduler's own bookkeeping
 * (`since`, `shown`, `nextAlarm`: [com.ensydo.shared.Alarms]) is in the same preferences.
 */
object AlarmBook {
    private const val TAG = "EnsydoAlarms"
    private const val PREFS = "ensydo-alarms"
    private const val LIST = "list"

    fun prefs(c: Context): SharedPreferences = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** Keeps the core's alarms screen ([AlarmsModel]) as it is; false when it couldn't be sealed. */
    fun save(c: Context, screen: String): Boolean {
        OffMain.check("AlarmBook.save")
        val sealed = try {
            Vault.seal(screen, first = false)
        } catch (e: Exception) {
            Log.w(TAG, "the alarms couldn't be sealed: ${e::class.simpleName}")
            return false
        }
        return prefs(c).edit().putString(LIST, sealed).commit()
    }

    /** The alarms kept; none before the first save, or when they can't be opened. */
    fun load(c: Context): List<Alarm> = read(c).orEmpty()

    /** The alarms kept; null before the first save, or when they can't be opened. */
    fun read(c: Context): List<Alarm>? = kept(c)?.alarms

    /** The alarms kept, and which reminders were seen: per task or routine, when the latest one seen fired. */
    class Kept(val alarms: List<Alarm>, val seen: Map<String, Long>)

    /** [Kept]; null as [read]. */
    fun kept(c: Context): Kept? {
        OffMain.check("AlarmBook.read")
        val sealed = prefs(c).getString(LIST, null) ?: return null
        return try {
            val screen = JSONObject(Vault.open(sealed))
            AlarmsModel.parse(screen)?.let { Kept(it, AlarmsModel.seen(screen)) }
        } catch (e: JSONException) {
            Log.w(TAG, "the alarms didn't parse")
            null
        } catch (e: Exception) {
            Log.w(TAG, "the alarms couldn't be opened: ${e::class.simpleName}")
            null
        }
    }

    /** Signed out: nothing is kept, the bookkeeping included. */
    fun clear(c: Context) {
        OffMain.check("AlarmBook.clear")
        prefs(c).edit().clear().commit()
    }
}
