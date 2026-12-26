package com.ensydo.nativeapp.feedback

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import android.os.Process
import android.os.SystemClock
import com.ensydo.nativeapp.movein.MoveTrace
import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * The app stopped unexpectedly (8hkzzCvi): the web shows its crash card when a part of the page
 * fails and the rest goes on; on Android a crash ends the process, so the card shows at the next
 * start, once for each crash: that something went wrong and nothing was lost (every change is
 * saved as it's made). Android's ways of knowing: [install]'s handler notes an uncaught exception's
 * time before the system ends the process; from Android 11, `ApplicationExitInfo` adds what no
 * handler sees (a crash in the core's native code, an app not responding).
 */
object Crashes {
    /** A crash older than this at the next start isn't told about any more: news of another day. */
    const val FRESH_MS = 24 * 60 * 60 * 1000L

    private const val PREFS = "crashes"
    private const val SEEN = "seen"
    private const val MARK = "last-crash"
    private const val DETAILS = "last-crash.json"

    private val shown = MutableStateFlow<Long?>(null)

    /** The crash the card tells of (its time), or none. */
    val card: StateFlow<Long?> = shown.asStateFlow()

    private val noted = MutableStateFlow<JSONObject?>(null)

    /**
     * What [card]'s crash was, for "Send a report?" (the core's `report` feature builds the
     * report from it): `place` (`app`, `native`, `anr`), `name`, `message`, `frames` (`at …`),
     * `at`, `uptime`. Only the error, never what was on screen.
     */
    val crash: StateFlow<JSONObject?> = noted.asStateFlow()

    /** The card went (its time ran out, it was swiped away or closed). */
    fun dismiss() {
        shown.value = null
    }

    /** The crash's report was answered (sent, Not now, Don't ask again): not asked about again. */
    fun answered() {
        noted.value = null
    }

    /** Notes an uncaught exception's time before the system's handler ends the process. */
    fun install(context: Context) {
        val app = context.applicationContext
        val next = Thread.getDefaultUncaughtExceptionHandler()
        if (next is Noting) return
        Thread.setDefaultUncaughtExceptionHandler(Noting(File(app.filesDir, MARK), next))
    }

    private class Noting(val file: File, val next: Thread.UncaughtExceptionHandler?) : Thread.UncaughtExceptionHandler {
        override fun uncaughtException(t: Thread, e: Throwable) {
            try {
                val at = System.currentTimeMillis()
                file.writeText(at.toString())
                File(file.parentFile, DETAILS).writeText(details(e, at).toString())
            } catch (_: Throwable) {
                // Noting it must never stand in the crash's way.
            }
            next?.uncaughtException(t, e)
        }
    }

    /**
     * The errors whose message can't hold what a person wrote (the core's `MESSAGE_SAFE`): the
     * runtime's own words about our code. Any other message often carries content without quotes
     * (a JSON value, a file's name), so it isn't kept, not even on the disk.
     */
    private val MESSAGE_SAFE = setOf(
        "java.lang.NullPointerException",
        "kotlin.KotlinNullPointerException",
        "java.lang.IndexOutOfBoundsException",
        "java.lang.ArrayIndexOutOfBoundsException",
        "java.lang.StringIndexOutOfBoundsException",
        "java.lang.ClassCastException",
        "java.lang.ArithmeticException",
        "java.util.ConcurrentModificationException",
    )

    /**
     * An uncaught exception as its report starts from: its class and code lines, and its message
     * only for a [MESSAGE_SAFE] error that wraps none.
     */
    internal fun details(e: Throwable, at: Long): JSONObject {
        val frames = JSONArray()
        e.stackTrace.take(30).forEach { frames.put("at $it") }
        val name = e.javaClass.name
        val cause = e.cause != null
        return JSONObject()
            .put("place", "app")
            .put("name", name)
            .put("message", if (!cause && name in MESSAGE_SAFE) e.message.orEmpty() else "")
            .put("cause", cause)
            .put("frames", frames)
            .put("at", at)
            .put("uptime", SystemClock.elapsedRealtime() - Process.getStartElapsedRealtime())
    }

    /**
     * At a start (off the main thread: files and the system's records): the newest crash since the
     * last one told of, if it's fresh, becomes [card]. Each crash is told of once.
     */
    fun check(context: Context, now: Long = System.currentTimeMillis()) {
        val app = context.applicationContext
        crashed(app, now)
        // The older app's data came only at a later try (SLPcqq4V): the card then comes with the offer ([offer]).
        if (noted.value == null) MoveTrace.take(app)?.let { noted.value = it }
    }

    /** The report about the move ([crash], no crash at all) can be sent: the card offers it. */
    fun offer(crash: JSONObject) {
        if (noted.value === crash) shown.value = crash.optLong("at")
    }

    private fun crashed(app: Context, now: Long) {
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        // The first time, only what came after this version was installed: the system also keeps the
        // Capacitor app's crashes, whose update this app may be.
        val seen = if (prefs.contains(SEEN)) prefs.getLong(SEEN, 0L) else installed(app).also { prefs.edit().putLong(SEEN, it).apply() }
        val mark = File(app.filesDir, MARK)
        val marked = runCatching { mark.readText().trim().toLong() }.getOrNull()
        val file = File(app.filesDir, DETAILS)
        val details = runCatching { JSONObject(file.readText()) }.getOrNull()
        mark.delete()
        file.delete()
        val exit = exited(app)
        val newest = listOfNotNull(marked, exit?.first).filter { it > seen }.maxOrNull() ?: return
        prefs.edit().putLong(SEEN, newest).apply()
        if (now - newest !in 0..FRESH_MS) return
        // The handler's own note for an exception (the system records the same crash a moment
        // later); else what the system knows of it (where, when).
        noted.value = details?.takeIf { newest == marked || exit?.second == "app" }
            ?: JSONObject().put("place", exit?.second ?: "app").put("at", newest)
        shown.value = newest
    }

    private fun installed(app: Context) = runCatching { app.packageManager.getPackageInfo(app.packageName, 0).lastUpdateTime }.getOrDefault(0L)

    /** The system's record of this app's last crash, native crash or not responding (Android 11+): its time and place. */
    private fun exited(context: Context): Pair<Long, String>? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null
        val am = context.getSystemService(ActivityManager::class.java) ?: return null
        val places = mapOf(
            ApplicationExitInfo.REASON_CRASH to "app",
            ApplicationExitInfo.REASON_CRASH_NATIVE to "native",
            ApplicationExitInfo.REASON_ANR to "anr",
        )
        return runCatching { am.getHistoricalProcessExitReasons(context.packageName, 0, 8) }
            .getOrNull()
            ?.filter { it.reason in places }
            ?.maxByOrNull { it.timestamp }
            ?.let { it.timestamp to places.getValue(it.reason) }
    }
}
