package com.ensydo.nativeapp.store

import android.content.Context
import android.content.SharedPreferences
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.feedback.FeedbackThreads
import com.ensydo.shared.Installer
import java.time.Instant
import java.time.ZoneId
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

/** What the rules look at (the web's `ReviewFacts`). */
internal data class ReviewFacts(
    /** The Play build, and Google Play installed it. */
    val fromPlay: Boolean,
    /** First install (ms); 0 when unknown. */
    val installedAt: Long,
    val usedDays: Int,
    val ticked: Int,
    val problemAt: Long?,
    val feedbackWaiting: Boolean,
    val askedAt: Long?,
    val online: Boolean,
    val now: Long,
)

/**
 * The store review prompt (Play build only, BSEQ5pHl; the web's lib/review-prompt.ts): at the
 * all-done moment, once the tick has played, the app asks Google Play for its review card
 * (Review.kt) when every rule holds. Never our own "Do you like Ensydo?" question first: Google
 * forbids review gating. Play decides whether its card shows and never says whether it did.
 *
 * Everything it counts stays on this device and is never sent.
 */
class ReviewPrompt internal constructor(
    private val prefs: () -> SharedPreferences,
    /** Whether this is the Play build installed by Play, and since when. */
    private val install: () -> Pair<Boolean, Long>,
    /** Whether task [id]'s list has no open task left. */
    private val allDone: suspend (id: String) -> Boolean,
    private val feedbackWaiting: () -> Boolean,
    private val online: () -> Boolean,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val asking = AtomicBoolean(false)

    /** The app is used now (at a start, on a tick): counts the day once. */
    suspend fun used() = withContext(Dispatchers.IO) { change { useDay(it) } }

    /** Something went wrong at [at] (a crash, a failure the app told of). */
    suspend fun problem(at: Long = now()) = withContext(Dispatchers.IO) {
        change { e -> if (at > getLong(PROBLEM, 0)) e.putLong(PROBLEM, at) }
    }

    /** Play is asked for its card now. */
    suspend fun asked() = withContext(Dispatchers.IO) { change { it.putLong(ASKED, now()) } }

    /**
     * Task [id] was ticked off: counts it, and says whether to ask Play now: every rule holds and,
     * once the tick has played, nothing open is left in the task's list.
     */
    suspend fun ticked(id: String): Boolean {
        withContext(Dispatchers.IO) {
            change {
                useDay(it)
                it.putInt(TICKED, getInt(TICKED, 0) + 1)
            }
        }
        if (!asking.compareAndSet(false, true)) return false
        return try {
            // The list is only looked at when nothing else stands against it.
            if (!withContext(Dispatchers.IO) { mayAsk(facts()) }) return false
            delay(PLAYED_MS)
            allDone(id)
        } finally {
            asking.set(false)
        }
    }

    private fun facts(): ReviewFacts {
        val p = prefs()
        val (fromPlay, installedAt) = install()
        fun time(key: String) = if (p.contains(key)) p.getLong(key, 0) else null
        return ReviewFacts(fromPlay, installedAt, p.getInt(DAYS, 0), p.getInt(TICKED, 0), time(PROBLEM), feedbackWaiting(), time(ASKED), online(), now())
    }

    private fun SharedPreferences.useDay(e: SharedPreferences.Editor) {
        val day = Instant.ofEpochMilli(now()).atZone(ZoneId.systemDefault()).toLocalDate().toString()
        if (getString(LAST_DAY, null) != day) e.putInt(DAYS, getInt(DAYS, 0) + 1).putString(LAST_DAY, day)
    }

    @Synchronized
    private fun change(write: SharedPreferences.(SharedPreferences.Editor) -> Unit) {
        val p = prefs()
        p.edit().also { p.write(it) }.apply()
    }

    companion object {
        private const val PREFS = "review"
        private const val DAYS = "days"
        private const val LAST_DAY = "lastDay"
        private const val TICKED = "ticked"
        private const val PROBLEM = "problemAt"
        private const val ASKED = "askedAt"

        private const val DAY_MS = 24 * 60 * 60 * 1000L

        /** The tick, its toast's arrival and the row's move have played. */
        internal const val PLAYED_MS = 2_500L

        /** The longest a screen's model is waited for. */
        private const val READ_MS = 3_000L

        /** The web's `REVIEW_NEEDS`. */
        internal fun mayAsk(f: ReviewFacts): Boolean =
            f.fromPlay &&
                f.installedAt > 0 && f.now - f.installedAt >= 14 * DAY_MS &&
                f.usedDays >= 7 &&
                f.ticked >= 15 &&
                (f.problemAt == null || f.now - f.problemAt >= 3 * DAY_MS) &&
                !f.feedbackWaiting &&
                (f.askedAt == null || f.now - f.askedAt >= 120 * DAY_MS) &&
                f.online

        /** Some thread waits for the team's answer (the web's `waitsForUs`). */
        internal fun waits(threads: FeedbackThreads): Boolean =
            threads.threads.any { it.status != "fixed" && it.status != "failed" && it.messages.lastOrNull()?.team == false }

        /** Whether the list task [id] is in has no open task left, as the core has it now. */
        internal suspend fun allDoneAround(screens: ScreenSource, id: String): Boolean = withContext(Dispatchers.Default) {
            screens.once(JSONObject().put("screen", "allDone").put("task", id).toString())?.optBoolean("done") ?: false
        }

        /** The core's model for [key], shown only until it's there; null when none came. */
        private suspend fun ScreenSource.once(key: String): JSONObject? {
            val changed = Channel<Unit>(Channel.CONFLATED)
            return watch(key) { changed.trySend(Unit) }.use {
                withTimeoutOrNull(READ_MS) {
                    while (true) {
                        read(key)?.let { return@withTimeoutOrNull JSONObject(it) }
                        changed.receive()
                    }
                    @Suppress("UNREACHABLE_CODE")
                    null
                }
            }
        }

        fun of(context: Context, screens: ScreenSource, feedback: () -> FeedbackThreads, online: () -> Boolean): ReviewPrompt {
            val app = context.applicationContext
            return ReviewPrompt(
                prefs = { app.getSharedPreferences(PREFS, Context.MODE_PRIVATE) },
                install = { (Review.BUILD && Installer.fromPlay(app)) to Installer.installedAt(app) },
                allDone = { allDoneAround(screens, it) },
                feedbackWaiting = { waits(feedback()) },
                online = online,
            )
        }

        private val ticks = MutableSharedFlow<String>(extraBufferCapacity = 16, onBufferOverflow = BufferOverflow.DROP_OLDEST)

        /** The tasks ticked off one at a time, wherever that was. */
        val ticked = ticks.asSharedFlow()

        /** Task [id] was ticked off. */
        fun tick(id: String) {
            ticks.tryEmit(id)
        }
    }
}
