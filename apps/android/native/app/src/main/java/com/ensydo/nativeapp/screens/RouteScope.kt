package com.ensydo.nativeapp.screens

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.bar.BarViewModel
import com.ensydo.nativeapp.screens.settings.SettingsViewModel
import com.ensydo.nativeapp.ui.Chrome

/**
 * What a route's screen is drawn with, and where it's registered: App.kt's `Destination` calls
 * each feature's `RouteScope.<feature>Routes()` (screens/<feature>/<Feature>Routes.kt), one line
 * per feature, and draws the screen the matching registration gave. A new route's screen is an
 * `on<Route.X> { … }` in its feature's file, not a branch in App.kt.
 */
class RouteScope(
    val route: Route,
    val vm: AppViewModel,
    val synced: SettingsViewModel,
    /** The phone bar's places (App.kt's: each route has its own view model owner, so not `viewModel {}` here). */
    val barPlaces: BarViewModel,
    private val current: State<UiState>,
    val ui: Chrome,
    /** The list page's scroll position, one per list (App.kt). */
    val listState: LazyListState,
    val onOpenTask: (TaskRow) -> Unit,
    val onSignIn: () -> Unit,
    /** Drawn below the page the back gesture is taking away: it shows, and changes nothing (its [ui] is its own). */
    val below: Boolean = false,
) {
    /** The app's state, read where it's drawn (so a change redraws only what reads it). */
    val state: UiState get() = current.value

    /** Ticks a task done, or back. */
    val onCheck: (TaskRow, Boolean) -> Unit = { t, done -> vm.setDone(t.id, done) }

    @PublishedApi
    internal var screen: (@Composable () -> Unit)? = null

    /** Draws [route] with [draw] when it's an [R]; the first registration that matches wins. */
    inline fun <reified R : Route> on(noinline draw: @Composable (R) -> Unit) {
        val r = route
        if (screen == null && r is R) screen = { draw(r) }
    }

    /** The route's screen. */
    @Composable
    fun Screen() = checkNotNull(screen) { "No screen registered for $route" }()
}
