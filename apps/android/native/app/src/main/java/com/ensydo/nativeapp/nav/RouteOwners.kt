package com.ensydo.nativeapp.nav

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel

/**
 * One [ViewModelStore] per route on the back stack: a screen's view model lives while its route
 * is on the stack (a rotation keeps it) and is cleared when the route leaves it, so its screen
 * stops being watched (what navigation-compose's back stack entries do).
 */
class RouteOwners : ViewModel() {
    private val stores = HashMap<Route, ViewModelStore>()

    fun owner(route: Route): ViewModelStoreOwner {
        val store = stores.getOrPut(route) { ViewModelStore() }
        return object : ViewModelStoreOwner {
            override val viewModelStore = store
        }
    }

    /** The stack changed: the routes no longer on it let their view models go; returns those. */
    fun keep(stack: List<Route>): Set<Route> {
        val gone = stores.keys - stack.toSet()
        for (r in gone) stores.remove(r)?.clear()
        return gone
    }

    override fun onCleared() {
        stores.values.forEach { it.clear() }
        stores.clear()
    }
}

/**
 * Draws [content] for each route of [shown] (the top one, and under the back gesture the one below
 * it, first), each with its own view model store (`viewModel { … }` inside is that route's) and
 * its own saved state, so a route under another keeps its scroll position for when it's back on
 * top. One that was drawn below and comes to the top goes on as it is.
 */
@Composable
fun WithRouteOwners(stack: List<Route>, shown: List<Route>, content: @Composable (Route) -> Unit) {
    val owners = viewModel<RouteOwners>()
    val saved = rememberSaveableStateHolder()
    // (The stack before, for a route restored with the app's state and left without having been drawn.)
    val before = remember { arrayOf(stack) }
    LaunchedEffect(stack) {
        for (r in owners.keep(stack) + (before[0] - stack.toSet())) saved.removeState(r.toString())
        before[0] = stack
    }
    for (route in shown) {
        key(route) {
            CompositionLocalProvider(LocalViewModelStoreOwner provides owners.owner(route)) {
                saved.SaveableStateProvider(route.toString()) { content(route) }
            }
        }
    }
}
