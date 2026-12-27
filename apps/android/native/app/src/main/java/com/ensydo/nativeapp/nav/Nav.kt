package com.ensydo.nativeapp.nav

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * The back stack. Every view goes on top ([go]), a place of the nav bar too (7TLYPFDU), and back
 * returns to the one before, as the web's history does; on the last one [com.ensydo.nativeapp.ui.LeaveGuard]
 * asks before the app closes. [start] is for what has no way back: signing in or out. Held by the app's view model, so a rotation keeps it, and saved with the app's state
 * ([RouteCode]), so it's there again after Android ended the process.
 */
class Nav(start: List<Route> = listOf(Route.Inbox)) {
    constructor(start: Route) : this(listOf(start))

    private val _stack = MutableStateFlow(start.ifEmpty { listOf(Route.Inbox) })
    val stack: StateFlow<List<Route>> = _stack.asStateFlow()

    val current: Route get() = _stack.value.last()

    /** Back was pressed, and the top page is still on its way out ([leaving]). */
    private var leaving = false

    /** The top page begins to leave; [back] follows once it's gone. What opens before that opens without it. */
    fun leaving() {
        leaving = true
    }

    /** Its way out ended early (something else is on screen): it's gone now, unless that took it along. */
    fun left() {
        if (leaving) back()
    }

    /** The stack without a page on its way out. */
    private fun settled(s: List<Route>): List<Route> = if (leaving && s.size > 1) s.dropLast(1) else s

    private fun change(to: (List<Route>) -> List<Route>) {
        _stack.update { to(settled(it)) }
        leaving = false
    }

    /** Opens [route] in place of the stack. */
    fun start(route: Route) {
        leaving = false
        _stack.value = listOf(route)
    }

    /**
     * Opens [route] on top. A view that's on the stack already moves up with the pages over it gone,
     * so two views opened in turn don't pile up; past [MAX_VIEWS] the oldest one goes.
     */
    fun go(route: Route) {
        change { s -> if (s.last() == route) s else capped(without(s, route) + route) }
    }

    /** [route] in place of the top one: another tab of the same tool, so back doesn't go through the tabs. */
    fun swap(route: Route) {
        // (It takes the place of a page on its way out too.)
        leaving = false
        _stack.update { s -> if (s.last() == route) s else capped(without(s.dropLast(1), route) + route) }
    }

    /**
     * A link's [routes] (views.url-links): on top of where the user is, so back returns there; with
     * [fresh] (the app was opened with the link) in place of the stack.
     */
    fun open(routes: List<Route>, fresh: Boolean) {
        if (routes.isEmpty()) return
        change { s ->
            when {
                fresh -> routes
                s.takeLast(routes.size) == routes -> s
                else -> capped(routes.fold(s) { on, r -> without(on, r) } + routes)
            }
        }
    }

    /** Back to [route] where it's on the stack, what's over it gone; else opens it on top. [gone] (a copy taken back) leaves the stack. */
    fun returnTo(route: Route, gone: Route? = null) {
        change { all ->
            val s = if (gone == null) all else without(all, gone)
            val at = s.lastIndexOf(route)
            if (at >= 0) s.take(at + 1) else capped(s + route)
        }
    }

    /** [route] is gone (deleted elsewhere): the view before it shows, or the Inbox when there's none. */
    fun leave(route: Route) {
        change { s -> without(s, route).ifEmpty { listOf(Route.Inbox) } }
    }

    /** Pops the top; false when there's nothing under it ([com.ensydo.nativeapp.ui.LeaveGuard]'s turn). */
    fun back(): Boolean {
        leaving = false
        if (_stack.value.size <= 1) return false
        _stack.update { it.dropLast(1) }
        return true
    }

    companion object {
        /**
         * How many views back goes through at most, the pages over a view not counted: each keeps its
         * model up to date in the core while it's on the stack.
         */
        const val MAX_VIEWS = 6

        /** [s] without [route]; a view takes the pages opened over it along, which make no sense without it. */
        private fun without(s: List<Route>, route: Route): List<Route> = buildList {
            var dropping = false
            for (r in s) {
                dropping = r == route || dropping && r !is Route.Top && route is Route.Top
                if (!dropping) add(r)
            }
        }

        private fun capped(s: List<Route>): List<Route> {
            val views = s.indices.filter { s[it] is Route.Top }
            return if (views.size <= MAX_VIEWS) s else s.drop(views[views.size - MAX_VIEWS])
        }
    }
}

/** The view on screen: the topmost one of its own, whatever page (a tag, a section of Settings) is over it. */
fun List<Route>.shown(): Route = lastOrNull { it is Route.Top } ?: first()
