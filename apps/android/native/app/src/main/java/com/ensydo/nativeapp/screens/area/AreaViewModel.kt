package com.ensydo.nativeapp.screens.area

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicReference

/**
 * Area [id]'s page over the core's area screen, read by windows as Upcoming and a list are
 * (`screens/window.rs`, [com.ensydo.nativeapp.screens.upcoming.UpcomingViewModel]): the core
 * publishes each list's heading and the rows of the window asked for, so a change costs the same
 * however many tasks the area's lists hold. The window is asked for before the screen is shown;
 * [window] moves it as the page scrolls. Parsing runs off the main thread.
 */
class AreaViewModel(private val screens: ScreenSource, id: String) : ViewModel() {
    private val key = Route.Area(id).coreKey
    private val changes = MutableStateFlow(0L)
    private val _state = MutableStateFlow<ScreenState<AreaModel>>(ScreenState.Loading)
    val state: StateFlow<ScreenState<AreaModel>> = _state.asStateFlow()

    /** The window asked for (the core's items, from to before to); moved by [window] on the main thread. */
    private val asked = AtomicReference(IntRange(0, FIRST - 1))

    private val watch: AutoCloseable

    init {
        send(asked.get())
        watch = screens.watch(key) { changes.update { it + 1 } }
        viewModelScope.launch(Dispatchers.Default) { changes.collectLatest { read() } }
    }

    private fun read() {
        val json = screens.read(key)?.let(::JSONObject)
        _state.value = try {
            when (json?.optString("screen")) {
                null, "loading" -> ScreenState.Loading
                "missing" -> ScreenState.Missing
                else -> ScreenState.Ready(AreaModel.parse(json)).also {
                    // A whole model: the core opened anew (or the ask went before it was there): ask again.
                    if (!it.model.windowed) send(asked.get())
                }
            }
        } catch (e: JSONException) {
            Log.w("EnsydoScreen", "An area's model didn't parse: ${e::class.simpleName}")
            ScreenState.Failed
        }
    }

    /**
     * The page shows the core's items [lo] to before [hi]: when the window read doesn't hold them
     * with [SLACK] to spare, asks for one [AROUND] them. On the main thread: it only sends.
     */
    fun window(lo: Int, hi: Int) {
        val a = asked.get()
        val count = ((_state.value as? ScreenState.Ready)?.model?.count ?: return).coerceAtLeast(0)
        if (a.first <= maxOf(0, lo - SLACK) && a.last + 1 >= minOf(count, hi + SLACK)) return
        val next = IntRange(maxOf(0, lo - AROUND), hi + AROUND - 1)
        if (asked.compareAndSet(a, next)) send(next)
    }

    private fun send(range: IntRange) {
        screens.send {
            JSONObject().put("feature", "screens").put("event", "window")
                .put("key", JSONObject(key)).put("from", range.first).put("to", range.last + 1)
        }
    }

    override fun onCleared() {
        watch.close()
    }

    private companion object {
        /** The first window: a phone's screens of rows, and some. */
        const val FIRST = 60

        /** How far past the rows shown a window reads, and how close they may come to its edge. */
        const val AROUND = 40
        const val SLACK = 10
    }
}
