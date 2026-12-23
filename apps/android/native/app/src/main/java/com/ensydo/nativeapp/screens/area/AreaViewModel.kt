package com.ensydo.nativeapp.screens.area

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.tickAtDayEnd
import com.ensydo.nativeapp.screens.board.MAX_COLUMN_WIDTH
import com.ensydo.nativeapp.screens.board.MIN_COLUMN_WIDTH
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.list.ListStore
import com.ensydo.nativeapp.screens.list.ViewConfig
import com.ensydo.nativeapp.screens.list.areaBoardKey
import com.ensydo.nativeapp.screens.list.areaKey
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.map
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
 *
 * How this device shows the area (View options: List or Board, sorting, column width; the
 * Completed chip) is its look, kept per area in [store] as a list's; a new look is a new key. While the core's model
 * says it's a board, the core's area board screen is read into [board] too.
 */
class AreaViewModel(private val screens: ScreenSource, private val id: String, private val store: ListStore? = null) : ViewModel() {
    private val _state = MutableStateFlow<ScreenState<AreaModel>>(ScreenState.Loading)
    val state: StateFlow<ScreenState<AreaModel>> = _state.asStateFlow()

    private val _board = MutableStateFlow<ScreenState<AreaBoardModel>>(ScreenState.Loading)

    /** The area's board (the core's area board screen), read only while it's laid out as one ([AreaModel.board]). */
    val board: StateFlow<ScreenState<AreaBoardModel>> = _board.asStateFlow()

    /** The look, null until read from the device. */
    private val look = MutableStateFlow(if (store == null) ListLook() else null)

    /** View options' Column width while its slider is dragged (dp), as a list's ([com.ensydo.nativeapp.screens.list.ListViewModel.columnWidth]). */
    private val _columnWidth = MutableStateFlow<Int?>(null)
    val columnWidth: StateFlow<Int?> = _columnWidth.asStateFlow()

    /** The key shown now and the window asked of it (the core's items, first to last). */
    private class Asked(val key: String, val range: IntRange)

    private val asked = AtomicReference<Asked?>(null)

    init {
        // @feature:areas.board
        // The board's routines check in on its day: the core is ticked when it ends.
        viewModelScope.tickAtDayEnd(screens, _board.map { (it as? ScreenState.Ready)?.model?.nextDayAt })
        if (store != null) {
            viewModelScope.launch(Dispatchers.IO) {
                look.value = store.look(id).copy(defaultView = store.defaultView(), defaultColumnWidth = store.defaultColumnWidth())
            }
        }
        viewModelScope.launch(Dispatchers.Default) {
            look.filterNotNull().collectLatest { look ->
                val key = areaKey(id, look)
                // Asked before it's shown, so the core's first model is a window already (around the last look's rows).
                val first = Asked(key, asked.get()?.range ?: IntRange(0, FIRST - 1))
                asked.set(first)
                send(first)
                val changes = MutableStateFlow(0L)
                val isBoard = MutableStateFlow<Boolean?>(null)
                val watch = screens.watch(key) { changes.update { it + 1 } }
                try {
                    coroutineScope {
                        launch { boardOf(look, isBoard) }
                        changes.collectLatest { read(key, isBoard) }
                    }
                } finally {
                    watch.close()
                }
            }
        }
    }

    /** While the area's model says it's a board ([isBoard]), shows the core's area board for [look] and reads it into [board]. */
    private suspend fun boardOf(look: ListLook, isBoard: StateFlow<Boolean?>) {
        isBoard.filterNotNull().distinctUntilChanged().collectLatest { on ->
            if (!on) {
                _board.value = ScreenState.Loading
                return@collectLatest
            }
            val key = areaBoardKey(id, look)
            val changes = MutableStateFlow(0L)
            val watch = screens.watch(key) { changes.update { it + 1 } }
            try {
                changes.collectLatest { readBoard(key) }
            } finally {
                watch.close()
            }
        }
    }

    private fun readBoard(key: String) {
        val json = screens.read(key)?.let(::JSONObject)
        _board.value = try {
            when (json?.optString("screen")) {
                null, "loading" -> _board.value
                "missing" -> ScreenState.Missing
                else -> ScreenState.Ready(AreaBoardModel.parse(json))
            }
        } catch (e: JSONException) {
            Log.w("EnsydoScreen", "an area's board didn't parse: ${e::class.simpleName}")
            ScreenState.Failed
        }
    }

    private fun read(key: String, isBoard: MutableStateFlow<Boolean?>) {
        val json = screens.read(key)?.let(::JSONObject)
        _state.value = try {
            when (json?.optString("screen")) {
                // A new look's key has no model yet: the last one stays until the core's arrives.
                null, "loading" -> _state.value
                "missing" -> ScreenState.Missing.also { isBoard.value = false }
                else -> ScreenState.Ready(AreaModel.parse(json)).also {
                    isBoard.value = it.model.board
                    // The core applies the width the drag ended on: the columns follow its model again.
                    _columnWidth.compareAndSet(it.model.options?.columnWidth, null)
                    // A whole model: the core opened anew (or the ask went before it was there): ask again.
                    val a = asked.get()
                    if (!it.model.windowed && a != null && a.key == key) send(a)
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
        val a = asked.get() ?: return
        val count = ((_state.value as? ScreenState.Ready)?.model?.count ?: return).coerceAtLeast(0)
        if (a.range.first <= maxOf(0, lo - SLACK) && a.range.last + 1 >= minOf(count, hi + SLACK)) return
        val next = Asked(a.key, IntRange(maxOf(0, lo - AROUND), hi + AROUND - 1))
        if (asked.compareAndSet(a, next)) send(next)
    }

    private fun send(a: Asked) {
        screens.send {
            JSONObject().put("feature", "screens").put("event", "window")
                .put("key", JSONObject(a.key)).put("from", a.range.first).put("to", a.range.last + 1)
        }
    }

    /** View options' List or Board, for this area on this device. */
    // @feature:areas.board
    fun setLayout(layout: String) = setLook { it.copy(layout = layout) }

    /** A View options choice: the full config. */
    fun setView(view: ViewConfig) = setLook { it.copy(view = view) }

    /** View options' Reset: the view set to what the core said, or cleared, and the board's own column width cleared. */
    fun resetView(reset: ViewConfig?) {
        _columnWidth.value = null
        setLook { it.copy(view = reset, columnWidth = null) }
    }

    /** Use for new lists: the options as they apply become this device's defaults for lists. */
    fun useForNewLists(view: ViewConfig) {
        look.update { it?.copy(defaultView = view) }
        store?.let { s -> viewModelScope.launch(Dispatchers.IO) { s.saveDefaultView(view) } }
    }

    /** The column width slider as it's dragged: shown, not kept. */
    fun dragColumnWidth(width: Int) {
        _columnWidth.value = width.coerceIn(MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH)
    }

    /** The drag's end: [width] becomes this area's own on this device. */
    fun setColumnWidth(width: Int) {
        val w = width.coerceIn(MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH)
        if (look.value?.columnWidth == w) {
            _columnWidth.value = null
            return
        }
        _columnWidth.value = w
        setLook { it.copy(columnWidth = w) }
    }

    /** The Completed chip's next stop (off, inline, section), kept for the area on this device. */
    // @feature:areas.page
    fun cycleDone() {
        setDoneMode((look.value ?: return).doneMode.next())
    }

    fun setDoneMode(mode: DoneMode) = setLook { it.withDoneMode(mode) }

    private fun setLook(change: (ListLook) -> ListLook) {
        val next = change(look.value ?: return)
        look.value = next
        store?.let { s -> viewModelScope.launch(Dispatchers.IO) { s.saveLook(id, next.copy(filter = null, defaultView = null, defaultColumnWidth = null)) } }
    }

    private companion object {
        /** The first window: a phone's screens of rows, and some. */
        const val FIRST = 60

        /** How far past the rows shown a window reads, and how close they may come to its edge. */
        const val AROUND = 40
        const val SLACK = 10
    }
}

/** The core's key for area [id]'s page as [look] shows it (`ScreenKey::Area`). */
internal fun areaKey(id: String, look: ListLook): String {
    val o = JSONObject().put("screen", "area").put("id", id)
    if (!look.isEmpty) o.put("look", look.toJson())
    return o.toString()
}
