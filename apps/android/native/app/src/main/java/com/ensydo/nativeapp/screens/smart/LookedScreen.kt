package com.ensydo.nativeapp.screens.smart

import android.util.Log
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.board.MAX_COLUMN_WIDTH
import com.ensydo.nativeapp.screens.board.MIN_COLUMN_WIDTH
import com.ensydo.nativeapp.screens.list.DoneKind
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.ListFilter
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.list.ViewConfig
import com.ensydo.nativeapp.screens.list.listWindow
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicReference

/**
 * Where a smart view's look is kept: [store], under [view]. With [doneKey] (a tag's or a saved
 * filter's view), its Completed choice is that view's own, as the web keeps it (`#viewDones`), not
 * on the look every tag or filter shares; one not chosen yet is the web's start, off and in a
 * section at the end (`#viewDoneOf`). Reads and writes disk: never on the main thread.
 */
class KeptLook(val store: SmartLookStore, val view: SmartView, val doneKey: String? = null) {
    fun read(): ListLook {
        val look = store.look(view)
        val key = doneKey ?: return look
        val done = store.done(key) ?: ListLook(showDone = false, doneSection = true)
        return look.copy(showDone = done.showDone, doneSection = done.doneSection)
    }

    fun save(look: ListLook) {
        val key = doneKey ?: return store.saveLook(view, look)
        // The shared look holds no Completed choice: that goes with the view's key.
        store.saveLook(view, look.copy(showDone = null, doneSection = null))
        store.saveDone(key, look)
    }
}

/**
 * A long screen of the core's whose key carries this device's look (Today, Upcoming, Anytime,
 * Someday; a tag's view with none), read by windows (`screens/window.rs`) as a list is
 * ([com.ensydo.nativeapp.screens.list.ListViewModel]): the look is read once from [kept] (none:
 * the empty look) and written on the side, off the main thread; a new look is a new key
 * ([keyOf]), so the old one is let go and the new one watched while [state] keeps the last model
 * until the core's next arrives. The window is asked for before a key is watched, around the rows
 * of the last key (a new look keeps the page where it was scrolled); [window] moves it.
 * [count] is a model's item count, -1 when the core sent it whole. What's typed in the page filter
 * ([setQuery]) and the tasks added while it's on ([tasksAdded]) ride in the look's filter for the
 * session, never kept.
 *
 * With [boardOf], the view can be a board (View options' Layout, Sk7dTdLv): while the look says
 * `board`, the board's key ([boardOf]) is watched in place of the view's and its model is
 * [board]'s; [state] keeps the view's last model meanwhile. A board is read whole (no window).
 * [showsBoard] says which is shown.
 */
class LookedScreen<T : Any>(
    private val scope: CoroutineScope,
    private val screens: ScreenSource,
    private val keyOf: (ListLook) -> String,
    private val kept: KeptLook?,
    io: CoroutineDispatcher,
    private val parse: (JSONObject) -> T,
    private val count: (T) -> Int,
    tasksAdded: Flow<String> = emptyFlow(),
    /** The core's key for the view as a board ([SmartView.boardKey]); null: it's never one. */
    private val boardOf: ((ListLook) -> String)? = null,
) {
    /** One at a time, so the last write is the one that stays. */
    private val io = io.limitedParallelism(1)

    /** The look, null until read from the device. */
    private val _look = MutableStateFlow(if (kept == null) ListLook() else null)
    val look: StateFlow<ListLook?> = _look.asStateFlow()

    private val _state = MutableStateFlow<ScreenState<T>>(ScreenState.Loading)
    val state: StateFlow<ScreenState<T>> = _state.asStateFlow()

    private val _board = MutableStateFlow<ScreenState<SmartBoardModel>>(ScreenState.Loading)

    /** The board's column width as dragged ([columnWidth]); declared before init, which reads boards. */
    private val _columnWidth = MutableStateFlow<Int?>(null)

    /** The view as a board, while the look shows it as one ([boardOf]). */
    val board: StateFlow<ScreenState<SmartBoardModel>> = _board.asStateFlow()

    private val _showsBoard = MutableStateFlow(false)

    /** The board's shown, not the list ([board], not [state]). */
    val showsBoard: StateFlow<Boolean> = _showsBoard.asStateFlow()

    /** What's typed in the page filter, kept apart so a keystroke before the look is read isn't lost. */
    @Volatile private var typed = ""

    /** The key shown now and the window asked of it (the core's items, from to before to; `allTags`: the Tags sheet is open; `done`: which kind its Completed section shows). */
    private data class Asked(val key: String, val from: Int, val to: Int, val allTags: Boolean = false, val done: DoneKind = DoneKind.All)

    /** Set for a new key (the look's thread) and moved by [window] (the main thread) only while that key is current. */
    private val asked = AtomicReference<Asked?>(null)

    init {
        // What was typed before the look was read (a restored filter field) isn't dropped.
        if (kept != null) scope.launch(this.io) { _look.value = kept.read().withQuery(typed) }
        // @feature:views.page-filter
        scope.launch(this.io) { tasksAdded.collect(::keepAdded) }
        scope.launch(Dispatchers.Default) {
            _look.filterNotNull().map(::keyFor).distinctUntilChanged().collectLatest { (key, isBoard) ->
                _showsBoard.value = isBoard
                if (isBoard) {
                    watchBoard(key)
                    return@collectLatest
                }
                val last = asked.get()
                val first = last?.copy(key = key) ?: Asked(key, 0, FIRST)
                asked.set(first)
                send(first)
                val changes = MutableStateFlow(0L)
                // A new key has no model yet: the last one stays until the core's arrives. After that, nothing is the core closing.
                var published = false
                val watch = screens.watch(key) { changes.update { it + 1 } }
                try {
                    changes.collectLatest { published = read(key, published) || published }
                } finally {
                    watch.close()
                }
            }
        }
    }

    /** The key [look] shows: the board's while it's a board (true), else the view's. */
    private fun keyFor(look: ListLook): Pair<String, Boolean> {
        val board = boardOf
        // (The column width is the board's: the list's key goes without it.)
        return if (board != null && look.layout == "board") {
            board(look) to true
        } else {
            keyOf(look.copy(columnWidth = null, defaultColumnWidth = null)) to false
        }
    }

    /** Watches the board's [key] until another key comes, its models into [board]. */
    private suspend fun watchBoard(key: String) {
        val changes = MutableStateFlow(0L)
        var published = false
        val watch = screens.watch(key) { changes.update { it + 1 } }
        try {
            changes.collectLatest { published = readBoard(key, published) || published }
        } finally {
            watch.close()
        }
    }

    /** Reads the board's [key] into [board]; true when it had one. */
    private fun readBoard(key: String, published: Boolean): Boolean {
        val json = screens.read(key)?.let(::JSONObject)
        val kind = json?.optString("screen")
        _board.value = try {
            when (kind) {
                null -> if (published) ScreenState.Loading else _board.value
                "loading" -> _board.value
                "missing" -> ScreenState.Missing
                else -> ScreenState.Ready(SmartBoardModel.parse(requireNotNull(json))).also {
                    // The width dragged to is the model's now: its own value goes.
                    _columnWidth.compareAndSet(it.model.board.options.columnWidth, null)
                }
            }
        } catch (e: JSONException) {
            Log.w("EnsydoScreen", "a smart view's board didn't parse: ${e::class.simpleName}")
            ScreenState.Failed
        }
        return kind != null && kind != "loading"
    }

    /** Reads [key]'s model into [state]; true when it had one. */
    private fun read(key: String, published: Boolean): Boolean {
        val json = screens.read(key)?.let(::JSONObject)
        val kind = json?.optString("screen")
        _state.value = try {
            when (kind) {
                null -> if (published) ScreenState.Loading else _state.value
                "loading" -> _state.value
                "missing" -> ScreenState.Missing
                else -> ScreenState.Ready(parse(requireNotNull(json))).also {
                    // A whole model: the core opened anew (or the ask went before it was there): ask again.
                    val a = asked.get()
                    if (count(it.model) < 0 && a != null && a.key == key) send(a)
                }
            }
        } catch (e: JSONException) {
            Log.w("EnsydoScreen", "a smart view's model didn't parse: ${e::class.simpleName}")
            ScreenState.Failed
        }
        return kind != null && kind != "loading"
    }

    /**
     * The page shows the core's items [lo] to before [hi]: when the window read doesn't hold them
     * with [SLACK] to spare, asks for one [AROUND] them. On the main thread: it only sends.
     */
    fun window(lo: Int, hi: Int) {
        val a = asked.get() ?: return
        val n = ((_state.value as? ScreenState.Ready)?.model?.let(count) ?: return).coerceAtLeast(0)
        if (a.from <= maxOf(0, lo - SLACK) && a.to >= minOf(n, hi + SLACK)) return
        val next = a.copy(from = maxOf(0, lo - AROUND), to = hi + AROUND)
        // A new look's key came meanwhile: this was the old one's (the new key reads around it).
        if (asked.compareAndSet(a, next)) send(next)
    }

    /**
     * The Tags chip's sheet opened or closed ([open]): the core's model has every tag its filter
     * offers only while it's open, else the first few and the chosen ones.
     */
    // @feature:tags.filter
    fun allTags(open: Boolean) = ask { it.copy(allTags = open) }

    /** A chip under Completed: which of its tasks it shows, for as long as the page is open. */
    // @feature:tasks.wont-do
    fun doneKind(kind: DoneKind) = ask { it.copy(done = kind) }

    /** Asks again with [change], when that's another ask. */
    private fun ask(change: (Asked) -> Asked) {
        while (true) {
            val a = asked.get() ?: return
            val next = change(a)
            if (next == a) return
            if (asked.compareAndSet(a, next)) return send(next)
        }
    }

    private fun send(a: Asked) {
        screens.send { listWindow(a.key, a.from, a.to, a.allTags, a.done) }
    }

    /** Sets the look and keeps it on the device (without its filter: the session's). */
    fun setLook(next: ListLook) {
        _look.value = next
        kept?.let { k -> scope.launch(io) { k.save(next.copy(filter = null)) } }
    }

    /** A View options choice: the full config; null (Reset) clears it, the core's defaults for the view apply. */
    fun setView(view: ViewConfig?) {
        val look = _look.value ?: return
        setLook(look.copy(view = view))
    }

    /** View options' Layout: `list` or `board` (Sk7dTdLv), kept with the rest of the look. */
    // @feature:views.smart-board
    fun setLayout(layout: String) {
        val look = _look.value ?: return
        setLook(look.copy(layout = layout.takeIf { it == "board" }))
    }

    /**
     * View options' Column width while its slider is dragged or until the core's board has it
     * (dp), as a list's ([com.ensydo.nativeapp.screens.list.ListViewModel.columnWidth]); null:
     * the board's own ([ListOptions.columnWidth][com.ensydo.nativeapp.screens.list.ListOptions]).
     */
    // @feature:board.column-width
    val columnWidth: StateFlow<Int?> = _columnWidth.asStateFlow()

    /** The slider's value as it's dragged, within the web's range: shown, not kept. */
    // @feature:board.column-width
    fun dragColumnWidth(width: Int) {
        _columnWidth.value = width.coerceIn(MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH)
    }

    /** The drag's end: [width] becomes the board's own on this device (the look's `columnWidth`). */
    // @feature:board.column-width
    fun setColumnWidth(width: Int) {
        val w = width.coerceIn(MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH)
        val look = _look.value ?: return
        // Already the look's: its board has it.
        if (look.columnWidth == w) {
            _columnWidth.value = null
            return
        }
        _columnWidth.value = w
        setLook(look.copy(columnWidth = w))
    }

    /** A board's Completed chip: its completed tasks in its columns or not (the list layout's place for them kept). */
    // @feature:views.smart-board
    fun showDone(show: Boolean) {
        val look = _look.value ?: return
        setLook(look.copy(showDone = show))
    }

    /** The Completed chip's next stop, from the stored look (so quick taps still go round). */
    fun cycleDone() {
        val look = _look.value ?: return
        setLook(look.withDoneMode(look.doneMode.next()))
    }

    fun setDoneMode(mode: DoneMode) {
        val look = _look.value ?: return
        setLook(look.withDoneMode(mode))
    }

    /** The filter chips' choice: in the look's filter, not written to the device. */
    // @feature:tags.filter
    fun setFilter(change: (ListFilter) -> ListFilter) {
        _look.update { look -> look?.copy(filter = change(look.filter ?: ListFilter()).takeIf { !it.isEmpty }) }
    }

    /** Reset: the chips' choices gone, Completed off, what's typed kept (the web's `clearTags`). */
    // @feature:tags.filter
    fun reset() {
        val look = _look.value ?: return
        setLook(look.reset())
    }

    /** What's typed in the page filter: in the look's filter, not written to the device. */
    // @feature:views.page-filter
    fun setQuery(query: String) {
        typed = query
        _look.update { look -> look?.withQuery(query) }
    }

    /** Task [id] was added: shown while the filter's on, though it may not match ([ListLook.withAdded]). */
    // @feature:views.page-filter
    fun keepAdded(id: String) {
        _look.update { look -> look?.withAdded(id) }
    }

    private companion object {
        /** The first window: a phone's screens of rows, and some. */
        const val FIRST = 60

        /** How far past the rows shown a window reads, and how close they may come to its edge. */
        const val AROUND = 40
        const val SLACK = 10
    }
}
