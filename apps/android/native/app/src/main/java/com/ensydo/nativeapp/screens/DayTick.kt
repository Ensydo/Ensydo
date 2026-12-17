package com.ensydo.nativeapp.screens

import com.ensydo.nativeapp.core.ScreenSource
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import org.json.JSONObject

/** A moment after the day ends, so the core's clock is surely past it. */
private const val TICK_LATE_MS = 1_000L

/**
 * When the day a screen's model named ends ([at], the core's `nextDayAt`, ms), sends the core a
 * `tick`, so the screen moves on to the next day (Today; a list's routines).
 */
fun CoroutineScope.tickAtDayEnd(screens: ScreenSource, at: Flow<Long?>) = launch {
    at.distinctUntilChanged().collectLatest { end ->
        if (end == null) return@collectLatest
        delay((end - System.currentTimeMillis()).coerceAtLeast(0) + TICK_LATE_MS)
        val now = System.currentTimeMillis()
        screens.send { JSONObject().put("feature", "screens").put("event", "tick").put("now", now) }
    }
}
