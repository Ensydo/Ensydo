package com.ensydo.nativeapp.feedback

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import java.io.File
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

    private val shown = MutableStateFlow<Long?>(null)

    /** The crash the card tells of (its time), or none. */
    val card: StateFlow<Long?> = shown.asStateFlow()

    /** The card went (its time ran out, it was swiped away or closed). */
    fun dismiss() {
        shown.value = null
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
                file.writeText(System.currentTimeMillis().toString())
            } catch (_: Throwable) {
                // Noting it must never stand in the crash's way.
            }
            next?.uncaughtException(t, e)
        }
    }

    /**
     * At a start (off the main thread: files and the system's records): the newest crash since the
     * last one told of, if it's fresh, becomes [card]. Each crash is told of once.
     */
    fun check(context: Context, now: Long = System.currentTimeMillis()) {
        val app = context.applicationContext
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val seen = prefs.getLong(SEEN, 0L)
        val mark = File(app.filesDir, MARK)
        val noted = runCatching { mark.readText().trim().toLong() }.getOrNull()
        mark.delete()
        val newest = listOfNotNull(noted, exited(app)).filter { it > seen }.maxOrNull() ?: return
        prefs.edit().putLong(SEEN, newest).apply()
        if (now - newest in 0..FRESH_MS) shown.value = newest
    }

    /** The system's record of this app's last crash, native crash or not responding (Android 11+). */
    private fun exited(context: Context): Long? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null
        val am = context.getSystemService(ActivityManager::class.java) ?: return null
        val reasons = setOf(ApplicationExitInfo.REASON_CRASH, ApplicationExitInfo.REASON_CRASH_NATIVE, ApplicationExitInfo.REASON_ANR)
        return runCatching { am.getHistoricalProcessExitReasons(context.packageName, 0, 8) }
            .getOrNull()
            ?.filter { it.reason in reasons }
            ?.maxOfOrNull { it.timestamp }
    }
}
