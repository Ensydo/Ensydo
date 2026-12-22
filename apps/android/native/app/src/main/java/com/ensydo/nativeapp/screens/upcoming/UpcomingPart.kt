package com.ensydo.nativeapp.screens.upcoming

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/** What Upcoming shows with the new bottom bar: its list, or the calendar. [tag] is what it's kept and tagged as. */
enum class UpcomingPart(val tag: String) { Tasks("list"), Calendar("calendar") }

/**
 * The part Upcoming showed last on this device, kept in the SharedPreferences "upcoming", so it
 * opens as it was left. Read and written off the main thread, as [com.ensydo.nativeapp.ui.DevStore].
 */
class UpcomingPartStore(private val prefs: () -> SharedPreferences) {
    private val _part = MutableStateFlow<UpcomingPart?>(null)

    /** Null until it has been read. */
    val part: StateFlow<UpcomingPart?> = _part.asStateFlow()

    @OptIn(ExperimentalCoroutinesApi::class)
    private val disk = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))

    /** Reads it once (a later call does nothing); a choice made meanwhile wins. The first time: the list. */
    fun load() {
        if (_part.value != null) return
        disk.launch {
            val kept = runCatching { prefs().getString(KEY, null) }.getOrNull()
            _part.compareAndSet(null, UpcomingPart.entries.firstOrNull { it.tag == kept } ?: UpcomingPart.Tasks)
        }
    }

    /** Shows [part] for now, without keeping it: a day opened from the list. */
    fun show(part: UpcomingPart) {
        _part.value = part
    }

    fun choose(part: UpcomingPart) {
        show(part)
        disk.launch { prefs().edit().putString(KEY, part.tag).commit() }
    }

    companion object {
        const val PREFS = "upcoming"
        const val KEY = "part"

        @Volatile
        private var app: UpcomingPartStore? = null

        /** The app's one store: whoever opens Upcoming as the calendar chooses it here first. */
        fun of(context: Context): UpcomingPartStore = app ?: synchronized(this) {
            app ?: context.applicationContext.let { c -> UpcomingPartStore { c.getSharedPreferences(PREFS, Context.MODE_PRIVATE) }.also { app = it } }
        }
    }
}
