package com.ensydo.nativeapp

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * Titles for links on this phone (Settings › Privacy, u16iJLeB): on unless switched off here, kept
 * in the SharedPreferences "privacy". The phone reads a link's page itself, without the server, so
 * this is this device's choice, not the web's synced `linkTitles` (which has the server read it).
 * Read and written off the main thread, as `DevStore`: [state] is null until it has been read, and
 * nothing is read from the web meanwhile; a change applies at once and is written after.
 */
class LinkTitlesStore(private val prefs: () -> SharedPreferences) {
    private val _state = MutableStateFlow<Boolean?>(null)
    val state: StateFlow<Boolean?> = _state.asStateFlow()

    @OptIn(ExperimentalCoroutinesApi::class)
    private val disk = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))

    /** On (read, and not switched off). */
    val on: Boolean get() = _state.value == true

    /** Reads it once (a later call does nothing); a change made meanwhile wins. */
    fun load(): Job = disk.launch {
        if (_state.value != null) return@launch
        // On unless switched off; a read that fails counts as off, so a phone where it was switched off never reads a page.
        val read = runCatching { prefs().getBoolean(ON, true) }.getOrDefault(false)
        _state.compareAndSet(null, read)
    }

    /** Switched on or off: at once, kept for the next start. */
    fun set(on: Boolean): Job {
        _state.value = on
        return disk.launch { prefs().edit().putBoolean(ON, on).commit() }
    }

    companion object {
        const val PREFS = "privacy"
        const val ON = "linkTitles"

        @Volatile
        private var app: LinkTitlesStore? = null

        /** The app's one store (the app reads it at start; Settings › Privacy changes it). */
        fun of(context: Context): LinkTitlesStore = app ?: synchronized(this) {
            app ?: context.applicationContext.let { c -> LinkTitlesStore { c.getSharedPreferences(PREFS, Context.MODE_PRIVATE) }.also { app = it } }
        }
    }
}
