package com.ensydo.nativeapp.capture

import android.content.Context
import android.content.SharedPreferences
import android.util.Log
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.nativeapp.reminders.ReminderWork
import com.ensydo.shared.Vault
import java.util.UUID
import java.util.concurrent.Executors
import org.json.JSONObject

/**
 * Tasks typed or spoken into quick add over other apps ([com.ensydo.app.QuickAddActivity]) and not
 * yet written by a core: the card closes at once, so each is on disk first, then a core writes it
 * ([ReminderActions.write]: the app's when it's open, else one of its own; [ReminderWork] what a
 * killed run left) and it goes. Each is the core's `add` event `quick` with the new task's id, so
 * one sent twice is one task. It stays until it's written: a typed task is never given up.
 *
 * Each is sealed with the Keystore, or not kept at all: what was typed is never on disk in the
 * clear. It belongs to the account signed in when it was typed: signing out takes it away
 * ([clear]), and another account's core never gets it ([waiting]).
 */
object QuickAdds {
    private const val TAG = "EnsydoQuickAdd"
    private const val PREFS = "ensydo-quick-adds"

    /** The write's time while the process still runs for the card that just closed. */
    private const val WRITE_MS = 9_000L

    /** What became of a task: [Kept] it will be written, [SignedOut] or [Failed] nothing was kept. */
    enum class Kept { Kept, SignedOut, Failed }

    /** One task: its [id], the [user] it's for, the core's [event]. */
    class Entry(val id: String, val user: String, val event: JSONObject)

    private fun prefs(c: Context): SharedPreferences = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /**
     * Keeps a task for the account signed in now: on disk, sealed, before this returns. The
     * session is read under the lock [clear] takes, so one typed while signing out is either
     * cleared with the rest or not kept.
     */
    @Synchronized
    fun add(c: Context, title: String, body: String, link: String, at: Long): Kept {
        OffMain.check("QuickAdds.add")
        return try {
            val user = DeviceKeys(c).session()?.userId ?: return Kept.SignedOut
            val id = UUID.randomUUID().toString()
            val event = AppViewModel.event("add", "quick").put("now", at).put("id", id).put("title", title)
            if (body.isNotEmpty()) event.put("body", body)
            if (link.isNotEmpty()) event.put("link", link)
            val sealed = Vault.seal(JSONObject().put("user", user).put("event", event).toString())
            if (prefs(c).edit().putString(id, sealed).commit()) Kept.Kept else Kept.Failed
        } catch (e: Exception) {
            Log.w(TAG, "a quick add couldn't be kept: ${e::class.simpleName}")
            Kept.Failed
        }
    }

    /**
     * What waits for the account signed in now, oldest first. Another account's goes, as does one
     * this phone's key can't open any more; a Keystore that fails for now leaves its own for later.
     */
    @Synchronized
    fun waiting(c: Context): List<Entry> {
        OffMain.check("QuickAdds.waiting")
        val kept = prefs(c).all
        if (kept.isEmpty()) return emptyList()
        val user = DeviceKeys(c).session()?.userId ?: return emptyList()
        val gone = mutableListOf<String>()
        val out = kept.mapNotNull { (id, sealed) ->
            try {
                val o = JSONObject(Vault.open(sealed as String))
                Entry(id, o.getString("user"), o.getJSONObject("event")).takeIf { it.user == user } ?: null.also { gone += id }
            } catch (_: Vault.Gone) {
                null.also { gone += id }
            } catch (e: Exception) {
                Log.w(TAG, "a quick add couldn't be opened: ${e::class.simpleName}")
                null
            }
        }
        if (gone.isNotEmpty()) prefs(c).edit().apply { gone.forEach(::remove) }.commit()
        return out.sortedBy { it.event.optLong("now") }
    }

    /** Whether anything is kept (opens nothing). */
    fun any(c: Context): Boolean {
        OffMain.check("QuickAdds.any")
        return prefs(c).all.isNotEmpty()
    }

    /** Written: it goes. */
    @Synchronized
    fun remove(c: Context, id: String) {
        OffMain.check("QuickAdds.remove")
        prefs(c).edit().remove(id).commit()
    }

    /** Signed out: nothing is written for the account that's gone. After its session went. */
    @Synchronized
    fun clear(c: Context) {
        OffMain.check("QuickAdds.clear")
        prefs(c).edit().clear().commit()
    }

    private fun worker(name: String) = Executors.newSingleThreadExecutor { Thread(it, name).apply { isDaemon = true } }

    /** Apart from each other: the next card doesn't wait for the last one's write. */
    private val keeper = worker("ensydo-quick-keep")
    private val writer = worker("ensydo-quick-write")

    /**
     * Keeps a task off the main thread, says so to [then] (on [keeper]'s thread), and has it written.
     * None while the app's profile moves out of its store (Start syncing): it would be left behind.
     */
    fun save(c: Context, title: String, body: String, link: String, then: (Kept) -> Unit) {
        val app = c.applicationContext
        val at = System.currentTimeMillis()
        keeper.execute {
            val kept = if (ReminderActions.live?.moving() == true) Kept.Failed else add(app, title, body, link, at)
            then(kept)
            if (kept == Kept.Kept) {
                ReminderWork.later(app)
                writer.execute { runCatching { ReminderActions.write(app, System.nanoTime() + WRITE_MS * 1_000_000) } }
            }
        }
    }
}
