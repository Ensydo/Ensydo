package com.ensydo.nativeapp.movein

import android.content.Context
import android.os.Build
import android.util.Log
import com.ensydo.nativeapp.core.MoveGate
import java.io.File
import java.io.IOException
import org.json.JSONObject

/**
 * How the move's tries went, for "Send report" (SLPcqq4V): nobody else learns of a move that failed.
 * Kept in `noBackupFilesDir/move/trace` until it went well or was asked about, as a try may run while
 * the app is closed. It's what the core builds the report from (its `report::Crash` with `moved`): the
 * step, the kind of failure, counts and versions, never a name or anything moved. `server` is where the
 * report goes, not what's in it.
 */
internal object MoveTrace {
    private fun file(c: Context) = File(MoveGate.dir(c), "trace")

    private fun read(c: Context): JSONObject? = runCatching { JSONObject(file(c).readText()) }.getOrNull()

    /** A try ended with [ended], after [step], of [entries] in all ([server]: their account's, if it was read). */
    fun note(c: Context, ended: Moved, step: String, entries: Long, server: String) {
        val before = read(c)
        val next = of(c, ended, step, entries, server, before)
        val well = ended is Moved.Done && ended.whole
        // Nothing to tell of, or they've been asked about it already.
        if (well && (next.getJSONObject("moved").getInt("failed") == 0 || before?.optBoolean("asked") == true)) return drop(c)
        try {
            MoveGate.note(file(c), next.toString())
        } catch (e: IOException) {
            Log.w("EnsydoMove", "the try couldn't be noted")
        }
    }

    private fun of(c: Context, ended: Moved, step: String, entries: Long, server: String, before: JSONObject?): JSONObject {
        val then = before?.optJSONObject("moved")
        // What worked after a failure tells of that failure.
        val done = ended is Moved.Done
        val moved = JSONObject()
            .put("end", when (ended) {
                is Moved.Done -> "done"
                is Moved.Locked -> "locked"
                Moved.NoSpace -> "noSpace"
                is Moved.Failed -> "failed"
            })
            .put("reason", when (ended) {
                is Moved.Failed -> ended.reason
                is Moved.Locked -> ended.way.name
                Moved.NoSpace -> ""
                is Moved.Done -> then?.optString("reason").orEmpty()
            })
            .put("step", if (done && then != null) then.optString("step") else step)
            .put("failed", (then?.optInt("failed") ?: 0) + if (ended is Moved.Failed) 1 else 0)
            .put("entries", entries.coerceAtLeast(0))
            .put("left", when (ended) {
                is Moved.Done -> ended.unreadable
                is Moved.Locked -> ended.rest.entries
                else -> 0
            }.coerceAtLeast(0))
            .put("from", oldVersion(c))
            .put("android", Build.VERSION.RELEASE.orEmpty())
        return JSONObject()
            .put("place", "move")
            .put("at", System.currentTimeMillis())
            .put("moved", moved)
            .put("server", server)
            .put("asked", before?.optBoolean("asked") == true)
    }

    /** The Capacitor app's version, as it noted it at its last start (Capacitor's Bridge.java). */
    private fun oldVersion(c: Context): String =
        runCatching { c.getSharedPreferences("CapWebViewSettings", Context.MODE_PRIVATE).getString("lastBinaryVersionName", null) }.getOrNull().orEmpty()

    /** What the page that shows [ended] would report. When it couldn't be noted (a full disk) only what it ended with. */
    fun of(c: Context, ended: Moved): JSONObject {
        val only = of(c, ended, "", 0, "", null)
        val what = { o: JSONObject -> o.optJSONObject("moved")?.let { it.optString("end") to if (ended is Moved.Done) "" else it.optString("reason") } }
        return read(c)?.takeIf { what(it) == what(only) } ?: only
    }

    /** They sent it, or didn't want to: not once more in the app when the next try goes well. */
    fun asked(c: Context) {
        val note = read(c) ?: return
        runCatching { MoveGate.note(file(c), note.put("asked", true).toString()) }
    }

    fun drop(c: Context) {
        file(c).delete()
    }

    /**
     * The move went well, but not at the first try, and nobody was asked about it: for the app's crash card,
     * which [drop]s it once it asks. What didn't move was asked about on the move's own page, and what waits
     * for a log-in isn't over.
     */
    fun take(c: Context): JSONObject? {
        val note = read(c) ?: return null
        if (!MoveGate.settled(c)) return null
        val moved = note.optJSONObject("moved")
        if (moved?.optString("end") != "done") return null
        if (moved.optLong("left") == 0L && !note.optBoolean("asked")) return note
        if (!MoveGate.untold(c)) drop(c)
        return null
    }
}
