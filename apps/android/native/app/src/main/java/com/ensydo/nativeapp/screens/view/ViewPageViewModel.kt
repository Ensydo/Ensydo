package com.ensydo.nativeapp.screens.view

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.list.ViewConfig
import com.ensydo.nativeapp.screens.smart.KeptLook
import com.ensydo.nativeapp.screens.smart.LookedScreen
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.StateFlow

/**
 * A view (the core's `{"screen":"view",…}` key: a tag's, Anytime, Someday, later a saved filter)
 * read by windows as Upcoming is ([com.ensydo.nativeapp.screens.upcoming.UpcomingViewModel],
 * `screens/window.rs`): the core publishes the groups and the rows of the window asked for, so a
 * change costs the same with 20,000 tasks in it as with 200. The window is asked for before the
 * screen is shown; [window] moves it as the page scrolls. Parsing runs off the main thread;
 * ticking goes through the app's write. Anytime's and Someday's look (View options, the
 * Completed chip) is this device's ([kept], 4jaNp1Lu) and travels in the key ([keyOf]); a tag's
 * view has a key of its own and no look.
 */
class ViewPageViewModel(
    screens: ScreenSource,
    keyOf: (ListLook) -> String,
    kept: KeptLook? = null,
    io: CoroutineDispatcher = Dispatchers.IO,
) : ViewModel() {
    /** A view with a key of its own and no look (a tag's). */
    constructor(screens: ScreenSource, key: String) : this(screens, { key })

    private val screen = LookedScreen(viewModelScope, screens, keyOf, kept, io, { ViewPageModel.parse(it) }, { it.count })

    val state: StateFlow<ScreenState<ViewPageModel>> = screen.state

    /** The page shows the core's items [lo] to before [hi] (on the main thread: it only sends). */
    fun window(lo: Int, hi: Int) = screen.window(lo, hi)

    /** A View options choice; null: Reset (the core's defaults for the view). */
    // @feature:views.options
    fun setView(view: ViewConfig?) = screen.setView(view)

    /** The Completed chip's next stop. */
    fun cycleDone() = screen.cycleDone()
}
