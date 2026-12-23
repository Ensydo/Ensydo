package com.ensydo.nativeapp.ui

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.ensydo.nativeapp.nav.Route
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** The peeks shown on this device (the web's `ensydo:pull-peeks`). */
interface PullHintStore {
    fun load(): Int
    fun save(peeks: Int)

    companion object {
        private const val KEY = "pull-peeks"

        /** The app's SharedPreferences (`ensydo`, with the device's other choices). */
        fun prefs(context: Context): PullHintStore = object : PullHintStore {
            private val app = context.applicationContext

            // Opened on first use, which is off the main thread.
            private val prefs by lazy { app.getSharedPreferences("ensydo", Context.MODE_PRIVATE) }

            override fun load() = prefs.getInt(KEY, 0)

            override fun save(peeks: Int) {
                prefs.edit().putInt(KEY, peeks).apply()
            }
        }
    }
}

/**
 * How a person learns the pull down to search (the web's pull-hints.ts; the gesture is
 * [PullSearch]): a page opening shows the pull for a moment (the "peek"), at most [PEEKS] times on
 * this device, once per page in a session; pulling to search once means it's learned (no more peeks).
 */
@Stable
class PullHints {
    /** Peeks so far; until the store is read ([read]), as if all had shown. */
    private var shown by mutableStateOf(PEEKS)
    private var save: (Int) -> Unit = {}

    /** Pages that peeked this session. */
    private val peeked = mutableSetOf<Any>()

    /** The page on screen had its one chance to peek since it opened. */
    private var tried = false

    /** The page on screen, set by the app; null: none that peeks. */
    var page: Any? get() = open
        set(value) {
            if (value == open) return
            open = value
            tried = false
        }
    private var open by mutableStateOf<Any?>(null)

    /** Some peeks are left to show. */
    val left get() = shown < PEEKS

    fun read(shown: Int, save: (Int) -> Unit) {
        this.shown = shown
        this.save = save
    }

    /** Whether [page] is still to peek, once it has settled ([tried]). */
    fun due(page: Any) = left && page !in peeked && !tried

    /** [page] has settled: it peeks now or, if something is in the way, not until it's opened again. */
    fun tried() {
        tried = true
    }

    /** [page] peeks now. */
    fun peeks(page: Any) {
        peeked += page
        set(shown + 1)
    }

    /** The pull opened the search: learned. */
    fun pulled() {
        if (left) set(PEEKS)
    }

    private fun set(n: Int) {
        shown = n
        save(n)
    }

    companion object {
        const val PEEKS = 3
    }
}

/** Reads [PullHints]' count off the main thread and keeps it in [store]. */
@Composable
internal fun PullHintsKept(hints: PullHints, store: PullHintStore) = LaunchedEffect(hints, store) {
    val shown = withContext(Dispatchers.IO) { store.load() }
    // (Read by now, so a save only changes memory and is written later.)
    hints.read(shown, store::save)
}

/** Whether [route]'s page peeks: every view, but not Settings (a dialog on the web). */
internal fun peeksPull(route: Route) = route.coreKey != Route.Settings.coreKey && route != Route.Licenses && route.coreKey != Route.Calendars.coreKey && route.coreKey != Route.Groups.coreKey

/** Nothing is open over the page, and nothing else plays on it: a peek may show. */
internal val Chrome.calmForPeek
    get() = barCard == null && card == null && sheet == null && headerMenu == null && !holdMenu && !searchLifted && !plusDemo.playing
