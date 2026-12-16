package com.ensydo.nativeapp.screens.calendar

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject

/**
 * The calendar (the web's phone Month): one core screen per month the pager has on hand
 * (`{"screen":"calendar","month":…}`; this month's without one). As [com.ensydo.nativeapp.screens.ScreenViewModel]
 * does for one key, each month is watched while a page shows it, and read and parsed off the main
 * thread on each change; a month no page shows any more stops being watched, so the core drops it.
 */
class CalendarViewModel(private val screens: ScreenSource) : ViewModel() {
    private class Month(val watch: AutoCloseable, val job: Job, val tick: Job, val state: StateFlow<ScreenState<CalendarModel>>) {
        var users = 0
    }

    private val months = HashMap<String?, Month>()

    /** [month]'s model (`YYYY-MM`; null: this month's) while the caller holds it: [release] it after. */
    fun hold(month: String?): StateFlow<ScreenState<CalendarModel>> {
        val m = months.getOrPut(month) { watch(month) }
        m.users++
        return m.state
    }

    fun release(month: String?) {
        val m = months[month] ?: return
        if (--m.users > 0) return
        months.remove(month)
        m.job.cancel()
        m.tick.cancel()
        m.watch.close()
    }

    private fun watch(month: String?): Month {
        val key = Route.Calendar.keyOf(month)
        val changes = MutableStateFlow(0L)
        val state = MutableStateFlow<ScreenState<CalendarModel>>(ScreenState.Loading)
        val watch = screens.watch(key) { changes.update { it + 1 } }
        val job = viewModelScope.launch(Dispatchers.Default) {
            changes.collectLatest {
                val json = screens.read(key)?.let(::JSONObject)
                state.value = try {
                    when (json?.optString("screen")) {
                        null, "loading" -> ScreenState.Loading
                        "missing" -> ScreenState.Missing
                        else -> ScreenState.Ready(CalendarModel.parse(json))
                    }
                } catch (e: JSONException) {
                    Log.w(TAG, "the calendar's model didn't parse: ${e::class.simpleName}")
                    ScreenState.Failed
                }
            }
        }
        // When the day the core named ends, a `tick`, so today moves on (as Today's view model does).
        val tick = viewModelScope.launch {
            state.map { (it as? ScreenState.Ready)?.model?.nextDayAt }.distinctUntilChanged().collectLatest { at ->
                if (at == null) return@collectLatest
                delay((at - System.currentTimeMillis()).coerceAtLeast(0) + TICK_LATE_MS)
                val now = System.currentTimeMillis()
                screens.send { JSONObject().put("feature", "screens").put("event", "tick").put("now", now) }
            }
        }
        return Month(watch, job, tick, state.asStateFlow())
    }

    override fun onCleared() {
        months.values.forEach { it.watch.close() }
        months.clear()
    }

    private companion object {
        const val TAG = "EnsydoScreen"

        /** A moment after the day ends, so the core's clock is surely past it. */
        const val TICK_LATE_MS = 1_000L
    }
}
