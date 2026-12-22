package com.ensydo.nativeapp.core

import android.os.Process
import android.os.SystemClock

/**
 * When each step of a cold start was reached, in ms since the process began: which step waits for
 * which. Logged once with the open list on screen (`EnsydoStart`, MainActivity) and read by the
 * emulator's start runs (inspect/start.sh). Names and times only, never content.
 */
object StartMarks {
    private val reached = LinkedHashMap<String, Long>()

    @Volatile
    private var done = false

    /** [step] is reached now; only its first time counts, and nothing after the report. Any thread. */
    fun mark(step: String) {
        if (done) return
        synchronized(reached) { if (step !in reached) reached[step] = now() }
    }

    /** Whether [step] was reached (tests). */
    internal fun reached(step: String): Boolean = synchronized(reached) { step in reached }

    /** As in a new process (tests). */
    internal fun clear() {
        synchronized(reached) { reached.clear() }
        done = false
    }

    /** Ms since the process began. */
    fun now(): Long = SystemClock.uptimeMillis() - Process.getStartUptimeMillis()

    /** The steps in the order they were reached, `name=ms`, and the CPU time the process took; ends the marking. */
    fun report(): String {
        done = true
        val steps = synchronized(reached) { reached.entries.joinToString(" ") { (step, ms) -> "$step=$ms" } }
        return "$steps cpu=${Process.getElapsedCpuTime()}"
    }
}
