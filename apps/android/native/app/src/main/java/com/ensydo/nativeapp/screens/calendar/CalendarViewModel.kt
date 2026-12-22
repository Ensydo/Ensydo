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
 * The calendar: one core screen per page the pager has on hand, a month
 * (`{"screen":"calendar","month":…}`; this month's without one) or a run of days for Day, 3 days and
 * Schedule (`{"screen":"calendarDays","from":…,"count":…}`). As [com.ensydo.nativeapp.screens.ScreenViewModel]
 * does for one key, each month is watched while a page shows it, and read and parsed off the main
 * thread on each change; a month no page shows any more stops being watched, so the core drops it.
 */
class CalendarViewModel(
    private val screens: ScreenSource,
    private val store: CalendarRangeStore = CalendarRangeStore.None,
) : ViewModel() {
    private val _range = MutableStateFlow<CalendarRange?>(null)

    /** The view chosen last on this device (the web's `ensydo:calendar-phone-range`); null until read. */
    val range: StateFlow<CalendarRange?> = _range.asStateFlow()

    init {
        viewModelScope.launch(Dispatchers.IO) { _range.compareAndSet(null, store.range() ?: CalendarRange.Month) }
    }

    /** The view picked in the view menu: kept for the next time the calendar opens. */
    // @feature:calendar.views
    fun choose(range: CalendarRange) {
        _range.value = range
        viewModelScope.launch(Dispatchers.IO) { store.save(range) }
    }

    private class Held(val watch: AutoCloseable, val job: Job, val tick: Job, val state: StateFlow<ScreenState<*>>) {
        var users = 0
    }

    private val held = HashMap<String, Held>()

    /** [month]'s model (`YYYY-MM`; null: this month's) while the caller holds it: [release] it after. */
    @Suppress("UNCHECKED_CAST")
    fun hold(month: String?): StateFlow<ScreenState<CalendarModel>> =
        holdKey(Route.Calendar.keyOf(month), CalendarModel::parse, { it.nextDayAt }) as StateFlow<ScreenState<CalendarModel>>

    fun release(month: String?) = releaseKey(Route.Calendar.keyOf(month))

    /** [count] days from [from] (null: today), as [hold]: [releaseDays] it after. */
    @Suppress("UNCHECKED_CAST")
    fun holdDays(from: String?, count: Int): StateFlow<ScreenState<CalendarDaysModel>> =
        holdKey(Route.Calendar.daysKeyOf(from, count), CalendarDaysModel::parse, { it.nextDayAt }) as StateFlow<ScreenState<CalendarDaysModel>>

    fun releaseDays(from: String?, count: Int) = releaseKey(Route.Calendar.daysKeyOf(from, count))

    /** Event [key]'s details, as [hold]: [releaseEvent] it after. */
    @Suppress("UNCHECKED_CAST")
    fun holdEvent(key: String): StateFlow<ScreenState<CalendarEventModel>> =
        holdKey(Route.Calendar.eventKeyOf(key), CalendarEventModel::parse, { null }) as StateFlow<ScreenState<CalendarEventModel>>

    fun releaseEvent(key: String) = releaseKey(Route.Calendar.eventKeyOf(key))

    /** What the calendar shows, as [hold]: [releaseLayers] it after. */
    @Suppress("UNCHECKED_CAST")
    fun holdLayers(): StateFlow<ScreenState<CalendarLayersModel>> =
        holdKey(Route.Calendar.LAYERS_KEY, CalendarLayersModel::parse, { null }) as StateFlow<ScreenState<CalendarLayersModel>>

    fun releaseLayers() = releaseKey(Route.Calendar.LAYERS_KEY)

    /** Rows shown or hidden: [changes] as the layers screen gave them (a row's, a group's or everything's). */
    fun layers(changes: LayerChanges) = screens.send {
        JSONObject().put("feature", "calendar").put("event", "layers").put("now", System.currentTimeMillis())
            .put("changes", changes.toJson())
    }

    /** Task [id] let go on [date]: its top at [minute] from midnight (unsnapped), or all day. */
    /** Event [key] made a task in the Inbox (`calendar.makeTask`; the core's toast offers its Undo). */
    // @feature:calendar.events
    fun makeTask(key: String, untitled: String) = screens.send {
        JSONObject().put("feature", "calendar").put("event", "makeTask").put("now", System.currentTimeMillis())
            .put("key", key).put("untitled", untitled)
    }

    /** Ticks or unticks task [id] (the core's `batch` Done and Not done, as the web's `toggle`). */
    // @feature:calendar.views
    fun setDone(id: String, done: Boolean) = screens.send {
        JSONObject().put("feature", "batch").put("event", if (done) "complete" else "reopen").put("now", System.currentTimeMillis())
            .put("ids", org.json.JSONArray().put(id))
    }

    fun move(id: String, date: String, minute: Int?) = screens.send {
        JSONObject().put("feature", "calendar").put("event", "move").put("now", System.currentTimeMillis())
            .put("id", id).put("date", date).put("minute", minute ?: JSONObject.NULL)
    }

    /** Task [id]'s bottom edge let go at [end] minutes from midnight (unsnapped). */
    fun resize(id: String, end: Int) = screens.send {
        JSONObject().put("feature", "calendar").put("event", "resize").put("now", System.currentTimeMillis())
            .put("id", id).put("end", end)
    }

    private fun <T : Any> holdKey(key: String, parse: (JSONObject) -> T, nextDayAt: (T) -> Long?): StateFlow<ScreenState<*>> {
        val h = held.getOrPut(key) { watch(key, parse, nextDayAt) }
        h.users++
        return h.state
    }

    private fun releaseKey(key: String) {
        val h = held[key] ?: return
        if (--h.users > 0) return
        held.remove(key)
        h.job.cancel()
        h.tick.cancel()
        h.watch.close()
    }

    private fun <T : Any> watch(key: String, parse: (JSONObject) -> T, nextDayAt: (T) -> Long?): Held {
        val changes = MutableStateFlow(0L)
        val state = MutableStateFlow<ScreenState<T>>(ScreenState.Loading)
        val watch = screens.watch(key) { changes.update { it + 1 } }
        val job = viewModelScope.launch(Dispatchers.Default) {
            changes.collectLatest {
                val json = screens.read(key)?.let(::JSONObject)
                state.value = try {
                    when (json?.optString("screen")) {
                        null, "loading" -> ScreenState.Loading
                        "missing" -> ScreenState.Missing
                        else -> ScreenState.Ready(parse(json))
                    }
                } catch (e: JSONException) {
                    Log.w(TAG, "the calendar's model didn't parse: ${e::class.simpleName}")
                    ScreenState.Failed
                }
            }
        }
        // When the day the core named ends, a `tick`, so today moves on (as Today's view model does).
        val tick = viewModelScope.launch {
            state.map { (it as? ScreenState.Ready)?.model?.let(nextDayAt) }.distinctUntilChanged().collectLatest { at ->
                if (at == null) return@collectLatest
                delay((at - System.currentTimeMillis()).coerceAtLeast(0) + TICK_LATE_MS)
                val now = System.currentTimeMillis()
                screens.send { JSONObject().put("feature", "screens").put("event", "tick").put("now", now) }
            }
        }
        return Held(watch, job, tick, state.asStateFlow())
    }

    override fun onCleared() {
        held.values.forEach { it.watch.close() }
        held.clear()
    }

    private companion object {
        const val TAG = "EnsydoScreen"

        /** A moment after the day ends, so the core's clock is surely past it. */
        const val TICK_LATE_MS = 1_000L
    }
}

/** Where the calendar's view is kept between launches (this device only, as the web's). */
interface CalendarRangeStore {
    /** The view kept, or null for none (the first time: Month). */
    fun range(): CalendarRange?

    fun save(range: CalendarRange)

    /** Keeps nothing (a test, a preview). */
    object None : CalendarRangeStore {
        override fun range(): CalendarRange? = null

        override fun save(range: CalendarRange) = Unit
    }

    companion object {
        /** The app's SharedPreferences (read and written off the main thread). */
        fun prefs(context: android.content.Context): CalendarRangeStore = object : CalendarRangeStore {
            private val prefs by lazy { context.getSharedPreferences("calendar", android.content.Context.MODE_PRIVATE) }

            override fun range() = prefs.getString(KEY, null)?.let { tag -> CalendarRange.entries.firstOrNull { it.tag == tag } }

            override fun save(range: CalendarRange) {
                prefs.edit().putString(KEY, range.tag).apply()
            }
        }

        private const val KEY = "range"
    }
}
