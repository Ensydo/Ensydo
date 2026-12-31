package com.ensydo.nativeapp.widget

import android.content.Context
import android.content.SharedPreferences
import android.util.Log
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.shared.Vault
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import org.json.JSONObject

/**
 * The widgets' tasks as the core last worked them out, kept so that a
 * widget shows them without a core: with the app closed, after a restart, offline. Sealed with the
 * Keystore (they carry titles) or not kept at all, and never without whose they are: only the
 * account signed in here has any. Today's ([GlanceModel]) and the lists to choose from
 * ([GlanceChoices]) are kept whether or not a widget is placed, so a new one has them; another
 * place's ([ListGlance]) only while a widget is of it ([WidgetPlaces]).
 */
object GlanceBook {
    private const val TAG = "EnsydoWidget"
    private const val PREFS = "ensydo-glance"
    private const val KEPT = "kept"
    private const val CHOICES = "choices"

    /** Before a place's [GlancePlace.text]. */
    private const val PLACE = "place:"

    private val _choicesKept = MutableStateFlow(0)

    /** Counts up as the lists to choose from are kept anew. */
    val choicesKept: StateFlow<Int> = _choicesKept.asStateFlow()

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
    fun save(c: Context, user: String, screen: String): Boolean = keep(c, user, KEPT, screen) { GlanceModel.parse(it) != null }

    /**
     * [save] for the list widgets: each of [screens] by its key ([GlancePlace.key],
     * [GlanceChoices.KEY]) that's of a placed widget; whether any was kept. Until this phone has had
     * everything once ([whole]; right after a log-in the lists are still on their way) one that
     * isn't there and wasn't yet isn't taken for deleted.
     */
    @Synchronized
    fun saveLists(c: Context, user: String, screens: Map<String, String>, whole: Boolean): Boolean {
        screens[GlanceChoices.KEY]?.let { s -> if (keep(c, user, CHOICES, s) { GlanceChoices.parse(it) != null }) _choicesKept.update { it + 1 } }
        val chosen = prune(c)
        // (Each of them, not only up to the first kept.)
        return chosen.count { p -> screens[p.key]?.let { s -> keep(c, user, PLACE + p.text, s) { ready(c, p, it, whole) } } == true } > 0
    }

    /** What's kept of places no widget is of any more goes; the places that have one. */
    @Synchronized
    fun prune(c: Context): Set<GlancePlace> {
        val chosen = WidgetPlaces.chosen(c)
        val old = prefs(c).all.keys.filter { it.startsWith(PLACE) } - chosen.map { PLACE + it.text }.toSet()
        if (old.isNotEmpty()) prefs(c).edit().apply { old.forEach(::remove) }.commit()
        return chosen
    }

    private fun ready(c: Context, place: GlancePlace, json: JSONObject, whole: Boolean): Boolean {
        val glance = ListGlance.parse(json) ?: return false
        return !glance.gone || whole || load(c, place) != null
    }

    private fun keep(c: Context, user: String, key: String, screen: String, ready: (JSONObject) -> Boolean): Boolean {
        OffMain.check("GlanceBook.save")
        val sealed = try {
            val json = JSONObject(screen)
            if (!ready(json)) return false
            Vault.seal(JSONObject().put("user", user).put("glance", json).toString(), first = false)
        } catch (e: Exception) {
            // (Only the kind: a message may quote the text.)
            Log.w(TAG, "the widget's tasks couldn't be kept: ${e::class.simpleName}")
            return false
        }
        if (signedIn(c) != user) return false
        return prefs(c).edit().putString(key, sealed).commit()
    }

    /** The signed-in account's; null: nobody is, nothing kept yet, or it can't be opened. */
    fun load(c: Context): GlanceModel? = open(c, KEPT, GlanceModel::parse)

    /** [load], for [place]. */
    fun load(c: Context, place: GlancePlace): ListGlance? = open(c, PLACE + place.text, ListGlance::parse)

    /** The lists to choose from; null as [load]'s. */
    fun choices(c: Context): GlanceChoices? = open(c, CHOICES, GlanceChoices::parse)

    @Synchronized
    private fun <T> open(c: Context, key: String, parse: (JSONObject) -> T?): T? {
        OffMain.check("GlanceBook.load")
        val sealed = prefs(c).getString(key, null) ?: return null
        return try {
            val o = JSONObject(Vault.open(sealed))
            if (o.getString("user") != signedIn(c)) null else parse(o.getJSONObject("glance"))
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
        for (key in prefs(c).all.keys.filter { it == KEPT || it.startsWith(PLACE) }) {
            try {
                val o = JSONObject(Vault.open(prefs(c).getString(key, null) ?: continue))
                val glance = o.getJSONObject("glance")
                val dropped = if (key == KEPT) GlanceModel.drop(glance, id, occ) else ListGlance.drop(glance, id, occ)
                if (dropped) prefs(c).edit().putString(key, Vault.seal(o.toString(), first = false)).commit()
            } catch (e: Exception) {
                Log.w(TAG, "a done task's row couldn't be taken out: ${e::class.simpleName}")
            }
        }
    }

    /** Signed out: nothing is kept. */
    @Synchronized
    fun clear(c: Context) {
        OffMain.check("GlanceBook.clear")
        prefs(c).edit().clear().commit()
    }
}
