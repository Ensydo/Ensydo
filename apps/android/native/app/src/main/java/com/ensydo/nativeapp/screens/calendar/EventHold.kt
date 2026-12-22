package com.ensydo.nativeapp.screens.calendar

import android.util.Log
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject

/**
 * The details of the event whose sheet is open over a Schedule (Today's, Upcoming's): the core's
 * `calendarEvent` screen, watched from [hold] until [release], one at a time, parsed on
 * [scope]'s default dispatcher.
 */
class EventHold(private val screens: ScreenSource, private val scope: CoroutineScope) {
    /** The event whose details are open: its key, its watch and its model. */
    private class Open(val key: String, val watch: AutoCloseable, val job: Job, val state: StateFlow<ScreenState<CalendarEventModel>>)

    private var open: Open? = null

    /** Event [key]'s details, watched until [release]: the one before is let go. */
    fun hold(key: String): StateFlow<ScreenState<CalendarEventModel>> {
        open?.takeIf { it.key == key }?.let { return it.state }
        open?.let(::close)
        val coreKey = Route.Calendar.eventKeyOf(key)
        val changes = MutableStateFlow(0L)
        val state = MutableStateFlow<ScreenState<CalendarEventModel>>(ScreenState.Loading)
        val watch = screens.watch(coreKey) { changes.update { it + 1 } }
        val job = scope.launch(Dispatchers.Default) {
            changes.collectLatest {
                val json = screens.read(coreKey)?.let(::JSONObject)
                state.value = try {
                    when (json?.optString("screen")) {
                        null, "loading" -> ScreenState.Loading
                        "missing" -> ScreenState.Missing
                        else -> ScreenState.Ready(CalendarEventModel.parse(json))
                    }
                } catch (e: JSONException) {
                    Log.w(TAG, "an event's model didn't parse: ${e::class.simpleName}")
                    ScreenState.Failed
                }
            }
        }
        return Open(key, watch, job, state.asStateFlow()).also { open = it }.state
    }

    /** Event [key] made a task in the Inbox (`calendar.makeTask`; the core's toast offers its Undo). */
    fun makeTask(key: String, untitled: String) {
        // The tap's time: `send`'s block runs later, on the core's thread.
        val now = System.currentTimeMillis()
        screens.send {
            JSONObject().put("feature", "calendar").put("event", "makeTask").put("now", now).put("key", key).put("untitled", untitled)
        }
    }

    /** Lets event [key] go, if it's the one held. */
    fun release(key: String) {
        open?.takeIf { it.key == key }?.let(::close)
    }

    /** Lets whatever is held go (the view model is cleared). */
    fun close() {
        open?.let(::close)
    }

    private fun close(o: Open) {
        o.job.cancel()
        o.watch.close()
        if (open === o) open = null
    }

    private companion object {
        const val TAG = "EnsydoScreen"
    }
}
