package com.ensydo.nativeapp.screens.upcoming

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.calendar.CalendarEventModel
import com.ensydo.nativeapp.screens.calendar.EventHold
import com.ensydo.nativeapp.screens.list.ViewConfig
import com.ensydo.nativeapp.screens.smart.KeptLook
import com.ensydo.nativeapp.screens.smart.LookedScreen
import com.ensydo.nativeapp.screens.smart.SmartLookStore
import com.ensydo.nativeapp.screens.smart.SmartView
import com.ensydo.nativeapp.screens.tickAtDayEnd
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map

/**
 * Upcoming over the core's Upcoming screen, read by windows as a list is (`screens/window.rs`,
 * [LookedScreen]): the core publishes the groups and the rows of the window asked for, so a change
 * costs the same with 20,000 tasks coming up as with 200. The window is asked for before the
 * screen is shown, so the first model is one already; [window] moves it as the page scrolls.
 * Parsing runs off the main thread; ticking goes through the app's write, as on a list. Its look
 * (View options, the Completed chip) is this device's ([SmartLookStore], 4jaNp1Lu) and travels in
 * the key. When one of the week's events ends, or the day does, it sends the core a `tick` (the
 * core's `nextChangeAt`), so the Schedule moves on.
 */
class UpcomingViewModel(
    private val screens: ScreenSource,
    looks: SmartLookStore? = null,
    io: CoroutineDispatcher = Dispatchers.IO,
) : ViewModel() {
    private val screen = LookedScreen(
        viewModelScope, screens, Route.Upcoming::keyOf, looks?.let { KeptLook(it, SmartView.Upcoming) }, io, { UpcomingModel.parse(it) }, { it.count },
    )

    val state: StateFlow<ScreenState<UpcomingModel>> = screen.state

    init {
        viewModelScope.tickAtDayEnd(screens, state.map { (it as? ScreenState.Ready)?.model?.events?.nextChangeAt })
    }

    /** The event whose details are open over the Schedule. */
    private val events = EventHold(screens, viewModelScope)

    /** Event [key]'s details (the core's `calendarEvent` screen), watched until [releaseEvent]. */
    // @feature:calendars.events-in-today
    fun holdEvent(key: String): StateFlow<ScreenState<CalendarEventModel>> = events.hold(key)

    fun releaseEvent(key: String) = events.release(key)

    /** Event [key] made a task in the Inbox. */
    fun makeEventTask(key: String, untitled: String) = events.makeTask(key, untitled)

    /** The page shows the core's items [lo] to before [hi] (on the main thread: it only sends). */
    fun window(lo: Int, hi: Int) = screen.window(lo, hi)

    /** A View options choice; null: Reset (the core's defaults for Upcoming). */
    // @feature:views.options
    fun setView(view: ViewConfig?) = screen.setView(view)

    /** The Completed chip's next stop. */
    fun cycleDone() = screen.cycleDone()

    override fun onCleared() {
        events.close()
    }
}
