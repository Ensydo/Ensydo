package com.ensydo.nativeapp.screens.calendar

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.store.ReviewPrompt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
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
    // Known at once when this process read or chose it before: the calendar draws its first frame.
    private val _range = MutableStateFlow(store.known())

    /**
     * The view chosen last on this device (the web's `ensydo:calendar-phone-range`); null until read
     * (only the first time the calendar opens after the app started).
     */
    val range: StateFlow<CalendarRange?> = _range.asStateFlow()

    // @feature:calendar.pinch-zoom
    // The store's (one for the app: every calendar screen shows the same zoom), else this one's.
    private val zooms: MutableStateFlow<Float?> = store.zooms ?: MutableStateFlow(null)

    /** The time grid's hour in dp as pinched on this device (the web's `ensydo:calendar-phone-zoom`): read with [range]. */
    val zoom: StateFlow<Float> = zooms.map { it ?: HOUR.value }.stateIn(viewModelScope, SharingStarted.Eagerly, zooms.value ?: HOUR.value)

    /** Whether the switch between views is put away in Month: read with [range]. */
    @Volatile
    var viewsHidden: Boolean = store.viewsHidden(read = false)
        private set

    // Whether the app is on screen: the clock's ticks wait while it isn't.
    private val shown = MutableStateFlow(true)

    init {
        if (_range.value == null || zooms.value == null) {
            viewModelScope.launch(Dispatchers.IO) {
                store.zoom()?.let { zooms.compareAndSet(null, it) }
                viewsHidden = store.viewsHidden()
                _range.compareAndSet(null, store.range() ?: CalendarRange.Month)
            }
        }
    }

    /** A pinch ended at [hour] dp an hour: shown by every calendar screen, and kept for the next time the calendar opens. */
    // @feature:calendar.pinch-zoom
    fun keepZoom(hour: Float) {
        zooms.value = hour
        viewModelScope.launch(Dispatchers.IO) { store.saveZoom(hour) }
    }

    /** The switch between views was put away in Month, or came back: kept for the next time. */
    // @feature:calendar.views
    fun keepViewsHidden(hidden: Boolean) {
        viewsHidden = hidden
        viewModelScope.launch(Dispatchers.IO) { store.saveViewsHidden(hidden) }
    }

    /** The app went off screen ([on] false) or came back: no tick while it's away, and one at once when it's back if one came due. */
    fun shown(on: Boolean) {
        shown.value = on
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
        holdKey(Route.Calendar.daysKeyOf(from, count), CalendarDaysModel::parse, { listOfNotNull(it.nextDayAt, it.planMovesAt).minOrNull() }) as StateFlow<ScreenState<CalendarDaysModel>>

    fun releaseDays(from: String?, count: Int) = releaseKey(Route.Calendar.daysKeyOf(from, count))

    /** To schedule (Plan mode), as [hold]: [releasePlan] it after. */
    @Suppress("UNCHECKED_CAST")
    fun holdPlan(): StateFlow<ScreenState<CalendarPlanModel>> =
        holdKey(PLAN_KEY, CalendarPlanModel::parse, { null }) as StateFlow<ScreenState<CalendarPlanModel>>

    fun releasePlan() = releaseKey(PLAN_KEY)

    /** Event [key]'s details, as [hold]: [releaseEvent] it after. */
    @Suppress("UNCHECKED_CAST")
    fun holdEvent(key: String): StateFlow<ScreenState<CalendarEventModel>> =
        holdKey(Route.Calendar.eventKeyOf(key), CalendarEventModel::parse, { null }) as StateFlow<ScreenState<CalendarEventModel>>

    fun releaseEvent(key: String) = releaseKey(Route.Calendar.eventKeyOf(key))

    /** What the calendar shows, as [hold]: [releaseLayers] it after. */
    @Suppress("UNCHECKED_CAST")
    fun holdLayers(): StateFlow<ScreenState<CalendarLayersModel>> {
        // How long ago the calendars were updated counts from the core's clock: set as the sheet
        // opens, then kept up while it's open.
        if (layersAge == null) {
            tick()
            layersAge = viewModelScope.launch {
                shown.collectLatest { on ->
                    while (on) {
                        delay(AGE_MS)
                        tick()
                    }
                }
            }
        }
        return holdKey(Route.Calendar.LAYERS_KEY, CalendarLayersModel::parse, { null }) as StateFlow<ScreenState<CalendarLayersModel>>
    }

    fun releaseLayers() {
        releaseKey(Route.Calendar.LAYERS_KEY)
        if (Route.Calendar.LAYERS_KEY in held) return
        layersAge?.cancel()
        layersAge = null
    }

    private var layersAge: Job? = null

    private fun tick() {
        val now = System.currentTimeMillis()
        screens.send { JSONObject().put("feature", "screens").put("event", "tick").put("now", now) }
    }

    // The events' time is the tap's, taken here: `send`'s block runs later, on the core's thread.

    /** Rows shown or hidden: [changes] as the layers screen gave them (a row's, a group's or everything's). */
    fun layers(changes: LayerChanges) {
        val now = System.currentTimeMillis()
        screens.send {
            JSONObject().put("feature", "calendar").put("event", "layers").put("now", now).put("changes", changes.toJson())
        }
    }

    /** Event [key] made a task in the Inbox (`calendar.makeTask`; the core's toast offers its Undo). */
    // @feature:calendar.events
    fun makeTask(key: String, untitled: String) {
        val now = System.currentTimeMillis()
        screens.send {
            JSONObject().put("feature", "calendar").put("event", "makeTask").put("now", now).put("key", key).put("untitled", untitled)
        }
    }

    /** Ticks or unticks task [id] (the core's `batch` Done and Not done, as the web's `toggle`). */
    // @feature:calendar.views
    fun setDone(id: String, done: Boolean) {
        val now = System.currentTimeMillis()
        screens.send {
            JSONObject().put("feature", "batch").put("event", if (done) "complete" else "reopen").put("now", now)
                .put("ids", org.json.JSONArray().put(id))
        }
        if (done) ReviewPrompt.tick(id)
    }

    /** Task [id] let go on [date]: its top at [minute] from midnight (unsnapped), or all day. */
    fun move(id: String, date: String, minute: Int?) {
        val now = System.currentTimeMillis()
        screens.send {
            JSONObject().put("feature", "calendar").put("event", "move").put("now", now)
                .put("id", id).put("date", date).put("minute", minute ?: JSONObject.NULL)
        }
    }

    /** Task [id] let go on [date] in the month: its time kept (`keep`, the web's month `grab`). */
    // @feature:calendar.drag-move
    fun moveToDay(id: String, date: String) {
        val now = System.currentTimeMillis()
        screens.send {
            JSONObject().put("feature", "calendar").put("event", "move").put("now", now)
                .put("id", id).put("date", date).put("keep", true)
        }
    }

    /** Plan mode: task [id] placed on [date] at [minute] as it is (a free stretch's start, not snapped), or all day. */
    fun place(id: String, date: String, minute: Int?) {
        val now = System.currentTimeMillis()
        screens.send {
            JSONObject().put("feature", "calendar").put("event", "move").put("now", now)
                .put("id", id).put("date", date).put("minute", minute ?: JSONObject.NULL).put("exact", true)
        }
    }

    /** Task [id]'s bottom edge let go at [end] minutes from midnight (unsnapped). */
    fun resize(id: String, end: Int) {
        val now = System.currentTimeMillis()
        screens.send { JSONObject().put("feature", "calendar").put("event", "resize").put("now", now).put("id", id).put("end", end) }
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
            val due = state.map { (it as? ScreenState.Ready)?.model?.let(nextDayAt) }.distinctUntilChanged()
            due.combine(shown) { at, on -> at.takeIf { on } }.distinctUntilChanged().collectLatest { at ->
                if (at == null) return@collectLatest
                delay((at - System.currentTimeMillis()).coerceAtLeast(0) + TICK_LATE_MS)
                tick()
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

        /** How often an age on screen ("5 minutes ago") is counted again. */
        const val AGE_MS = 30_000L
    }
}

/** Where the calendar's view is kept between launches (this device only, as the web's). */
interface CalendarRangeStore {
    /** The view kept, or null for none (the first time: Month). Reads storage: never on the main thread. */
    fun range(): CalendarRange?

    /** The view kept, when it's known without reading storage (read or saved before in this process). */
    fun known(): CalendarRange? = null

    fun save(range: CalendarRange)

    /** The hours' zoom kept (dp an hour), or null for none. Reads storage: never on the main thread. */
    fun zoom(): Float? = null

    /** The zoom as the app shows it now, for every calendar screen (null: not read yet); none: each view model has its own. */
    val zooms: MutableStateFlow<Float?>? get() = null

    fun saveZoom(hour: Float) = Unit

    /** Whether Month shows without the switch between views; with [read] false what's known without reading storage, else never on the main thread. */
    fun viewsHidden(read: Boolean = true): Boolean = false

    fun saveViewsHidden(hidden: Boolean) = Unit

    /** Keeps nothing (a test, a preview). */
    object None : CalendarRangeStore {
        override fun range(): CalendarRange? = null

        override fun save(range: CalendarRange) = Unit
    }

    companion object {
        /** The app's SharedPreferences (read and written off the main thread), the last value kept in memory too. */
        fun prefs(context: android.content.Context): CalendarRangeStore = object : CalendarRangeStore {
            private val prefs by lazy { context.getSharedPreferences("calendar", android.content.Context.MODE_PRIVATE) }

            override fun range() = prefs.getString(KEY, null)?.let { tag -> CalendarRange.entries.firstOrNull { it.tag == tag } }
                .also { last = it ?: CalendarRange.Month }

            override fun known() = last

            override fun save(range: CalendarRange) {
                last = range
                prefs.edit().putString(KEY, range.tag).apply()
            }

            override fun zoom() = prefs.getFloat(ZOOM, 0f).takeIf { it > 0f }

            override val zooms get() = shownZoom

            override fun saveZoom(hour: Float) {
                shownZoom.value = hour
                prefs.edit().putFloat(ZOOM, hour).apply()
            }

            override fun viewsHidden(read: Boolean) = if (read) prefs.getBoolean(VIEWS_HIDDEN, false).also { lastHidden = it } else lastHidden

            override fun saveViewsHidden(hidden: Boolean) {
                lastHidden = hidden
                prefs.edit().putBoolean(VIEWS_HIDDEN, hidden).apply()
            }
        }

        private const val KEY = "range"
        private const val ZOOM = "zoom"
        private const val VIEWS_HIDDEN = "month-views-hidden"

        /** The hours' zoom in this process, which every calendar screen shows. */
        private val shownZoom = MutableStateFlow<Float?>(null)

        /** The calendar's view in this process (a new calendar screen's view model starts with it). */
        @Volatile
        private var last: CalendarRange? = null

        /** [viewsHidden] in this process, read with the view. */
        @Volatile
        private var lastHidden = false
    }
}
