package com.ensydo.app

import android.content.Context
import android.content.SharedPreferences
import android.util.Log
import com.ensydo.shared.Vault
import java.io.File
import java.io.IOException
import java.util.UUID
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * What native code knows about the user's tasks, and what it still has to tell the web code.
 *
 * - The snapshot (snapshot.json) is written by the web code (the app or the background runner)
 *   after every sync and local change: upcoming reminders with their titles, Today's tasks for
 *   the widget, the next days' tasks for the watch, the lists for quick add, the app's language. Sealed by the Keystore (Vault, a key
 *   without user authentication), so reminders still fire with the phone locked, and a copy of
 *   the app's files shows no titles. Native code shows notifications and the widget from it
 *   without starting a WebView.
 * - The queue (queue.json) holds what the user did outside the app (Done, Snooze, a tick in the
 *   widget, a new task from quick add). It's shown as done at once, and kept until the web code
 *   has applied an entry and acknowledged it, so nothing is lost when a run fails.
 *
 * See docs/architecture.md ("Android app in the background").
 */
object Store {

    private const val TAG = "EnsydoStore"
    const val PREFS = "ensydo-native"

    private fun dir(c: Context) = File(c.filesDir, "native")

    /** A file's text, sealed by the Keystore (plain from before); null when unreadable. */
    @Synchronized
    private fun read(c: Context, name: String): String? = try {
        Vault.readSealed(File(dir(c), name))
    } catch (e: Exception) {
        Log.e(TAG, "reading $name failed", e)
        null
    }

    /** The same, but a failure to read throws: before writing back what was read. */
    @Synchronized
    private fun readStrict(c: Context, name: String): String? = Vault.readSealed(File(dir(c), name))

    @Synchronized
    private fun write(c: Context, name: String, text: String) {
        val d = dir(c)
        try {
            if (!d.exists() && !d.mkdirs()) throw IOException("can't create $d")
            Vault.writeSealed(File(d, name), text)
        } catch (e: Exception) {
            Log.e(TAG, "writing $name failed", e)
        }
    }

    fun prefs(c: Context): SharedPreferences = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    // The snapshot

    fun snapshot(c: Context): JSONObject {
        val s = read(c, "snapshot.json") ?: return JSONObject()
        return try {
            JSONObject(s)
        } catch (_: JSONException) {
            JSONObject()
        }
    }

    /** Replaces the snapshot, then updates everything shown from it. */
    @Throws(JSONException::class)
    fun setSnapshot(c: Context, json: String) {
        JSONObject(json) // refuse what isn't JSON before replacing a good one
        write(c, "snapshot.json", json)
        Reminders.forgetApplied(c)
        Watchdog.fresh(c)
        refresh(c)
    }

    /** After the snapshot or the queue changed: the next alarm, the widget, the notification, the watch. */
    fun refresh(c: Context) {
        Reminders.arm(c)
        Watchdog.ensure(c)
        TodayWidget.update(c)
        QuickAdd.refreshNotification(c)
        Wear.publish(c)
    }

    /** Forgets everything (logged out), also the shared files not attached yet. */
    fun clear(c: Context) {
        synchronized(this) {
            File(dir(c), "snapshot.json").delete()
            File(dir(c), "queue.json").delete()
            prefs(c).edit().clear().apply()
        }
        PendingShares.of(c).clear()
        Reminders.cancelAll(c)
        Watchdog.cancel(c)
        NoticeGroup.cancelAll(c)
        TodayWidget.update(c)
        QuickAdd.refreshNotification(c)
        Wear.publish(c)
    }

    // The queue

    @Synchronized
    fun queue(c: Context): JSONArray = parseQueue(read(c, "queue.json"))

    /** The queue to change: a Keystore failure throws rather than read as empty (and lose it). */
    @Synchronized
    private fun queueToChange(c: Context): JSONArray = parseQueue(readStrict(c, "queue.json"))

    private fun parseQueue(s: String?): JSONArray {
        if (s == null) return JSONArray()
        return try {
            JSONArray(s)
        } catch (_: JSONException) {
            JSONArray()
        }
    }

    /** Adds an action and has the background runner apply it soon. */
    fun enqueue(c: Context, entry: JSONObject) {
        synchronized(this) {
            if (!entry.has("qid")) entry.put("qid", UUID.randomUUID().toString())
            entry.put("at", System.currentTimeMillis())
            write(c, "queue.json", queueToChange(c).put(entry).toString())
        }
        refresh(c)
        NativePlugin.queued()
        BackgroundWork.runSoon(c)
    }

    /** Drops the entries the web code has applied. */
    fun ack(c: Context, qids: JSONArray) {
        val done = (0 until qids.length()).map { qids.optString(it) }.toSet()
        synchronized(this) {
            val all = queueToChange(c)
            val keep = JSONArray()
            for (i in 0 until all.length()) {
                val e = all.optJSONObject(i) ?: continue
                if (e.optString("qid") !in done) keep.put(e)
            }
            write(c, "queue.json", keep.toString())
        }
    }

    fun entry(type: String, itemId: String?): JSONObject {
        val e = JSONObject().put("type", type)
        if (itemId != null) e.put("itemId", itemId)
        return e
    }
}
