package com.ensydo.nativeapp.screens.today

import android.content.SharedPreferences
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.BrowseTiles
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.ScreenViewModel
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import org.json.JSONObject

/** What Today's circles say when no routine is due ([RoutineCircles]). */
enum class NoneDue {
    /** Nothing to say: the block stays away (not known yet, or its hint was closed). */
    Hidden,

    /** There are routines, none for today. */
    Today,

    /** No routine at all: what they're for, with a × that closes it for good. */
    Hint,
}

/** Whether the hint was closed on this device, in the SharedPreferences "routine-hint"; read and written off the main thread. */
class RoutineHintStore(private val prefs: () -> SharedPreferences) {
    fun closed(): Boolean = prefs().getBoolean(CLOSED, false)

    fun close() {
        prefs().edit().putBoolean(CLOSED, true).commit()
    }

    companion object {
        const val PREFS = "routine-hint"
        private const val CLOSED = "closed"
    }
}

/**
 * How Today finds its words when no routine is due today (j8hF0ROI): from how many the user has
 * (the core's [BrowseTiles]) and whether the hint was closed.
 */
class RoutineHintViewModel(
    screens: ScreenSource,
    private val store: RoutineHintStore,
    io: CoroutineDispatcher = Dispatchers.IO,
) : ScreenViewModel<BrowseTiles>(screens, BrowseTiles.KEY) {
    override fun parse(json: JSONObject) = BrowseTiles.parse(json)

    private val io = io.limitedParallelism(1)

    /** Null until read. */
    private val closed = MutableStateFlow<Boolean?>(null)

    val none: StateFlow<NoneDue> = combine(state, closed) { s, shut -> noneDue((s as? ScreenState.Ready)?.model?.routines, shut) }
        .stateIn(viewModelScope, SharingStarted.Eagerly, NoneDue.Hidden)

    init {
        viewModelScope.launch(this.io) { closed.compareAndSet(null, store.closed()) }
    }

    /** The hint's ×: it goes for good (the circles come with the first routine). */
    fun close() {
        closed.value = true
        viewModelScope.launch(io) { store.close() }
    }
}

/** What to say with [routines] in all (null: not known yet) and the hint [closed] (null: not read yet). */
internal fun noneDue(routines: Int?, closed: Boolean?): NoneDue = when {
    routines == null -> NoneDue.Hidden
    routines > 0 -> NoneDue.Today
    closed == false -> NoneDue.Hint
    else -> NoneDue.Hidden
}
