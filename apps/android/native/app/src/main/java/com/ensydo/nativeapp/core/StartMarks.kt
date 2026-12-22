package com.ensydo.nativeapp.core

import android.os.Process
import android.os.SystemClock
import java.util.concurrent.ConcurrentHashMap

/**
 * When each step of a cold start was reached, in ms since the process began: which step waits for
 * which. Logged once with the open list on screen (`EnsydoStart`, MainActivity) and read by the
 * emulator's start runs (inspect/start.sh). Names and times only, never content.
 */
object StartMarks {
    private val at = ConcurrentHashMap<String, Long>()

    @Volatile
    private var done = false

    /** [step] is reached now; only its first time counts, and nothing after the report. Any thread. */
    fun mark(step: String) {
        if (done) return
        at.putIfAbsent(step, now())
    }

    /** Ms since the process began. */
    fun now(): Long = SystemClock.uptimeMillis() - Process.getStartUptimeMillis()

    /** The steps in the order they were reached, `name=ms`, and the CPU time the process took; ends the marking. */
    fun report(): String {
        done = true
        val steps = at.entries.sortedBy { it.value }.joinToString(" ") { "${it.key}=${it.value}" }
        return "$steps cpu=${Process.getElapsedCpuTime()}"
    }
}
