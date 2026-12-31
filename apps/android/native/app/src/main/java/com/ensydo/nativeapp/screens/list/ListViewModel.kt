package com.ensydo.nativeapp.screens.list

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.tickAtDayEnd
import com.ensydo.nativeapp.screens.board.BoardModel
import com.ensydo.nativeapp.screens.board.MAX_COLUMN_WIDTH
import com.ensydo.nativeapp.screens.board.MIN_COLUMN_WIDTH
import com.ensydo.nativeapp.core.StartMarks
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONException
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicReference

/**
 * A list's page over the core's list screen. The look (View options, the Completed chip) is kept
 * per list on the device ([ListStore], read once at the start, the defaults for lists followed as they change, and written on the side, all off
 * the main thread) and travels in the screen's key: a new look is a new key, so the old one is
 * hidden and the new one shown while [state] keeps the last model until the core's next arrives.
 * The core lays the list out; this only picks the look and parses the model.
 *
 * A list is read by windows (`screens/window.rs`): the core publishes its head, the parts and the
 * rows of the window asked for, so a change to a list of thousands costs the same to copy and
 * parse as to one of a hundred. [window] moves the window as the page scrolls.
 */
class ListViewModel(
    private val screens: ScreenSource,
    private val listId: String,
    private val store: ListStore,
    io: CoroutineDispatcher = Dispatchers.IO,
    /** The new tasks' ids, as their adds end (the app's `AddEnds.added`): kept shown while filtering ([keepAdded]). */
    tasksAdded: Flow<String> = emptyFlow(),
    /** Reads the list's board while it's laid out as one; false: another reads it (an area's: [com.ensydo.nativeapp.screens.area.AreaViewModel]). */
    private val boards: Boolean = true,
) : ViewModel() {
    /** One at a time, so the last write is the one that stays. */
    private val io = io.limitedParallelism(1)

    /** The look, null until read from the device. */
    private val _look = MutableStateFlow<ListLook?>(null)
    val look: StateFlow<ListLook?> = _look.asStateFlow()

    /** What's typed in the page filter, kept apart so a keystroke before the look is read isn't lost. */
    @Volatile private var typed = ""

    /** Folded sections' keys (the section's id, `none:<list>`, `<list>:pinned`). */
    private val _folded = MutableStateFlow<Set<String>>(emptySet())
    val folded: StateFlow<Set<String>> = _folded.asStateFlow()

    private val _state = MutableStateFlow<ScreenState<ListModel>>(ScreenState.Loading)
    val state: StateFlow<ScreenState<ListModel>> = _state.asStateFlow()

    private val _board = MutableStateFlow<ScreenState<BoardModel>>(ScreenState.Loading)

    /** The list's board (the core's board screen), read only while the list is laid out as one ([ListModel.board]). */
    val board: StateFlow<ScreenState<BoardModel>> = _board.asStateFlow()

    /** The key shown now and the window asked of it (the core's items, from to before to; `allTags`: the Tags sheet is open; `done`: which kind its Completed section shows). */
    private data class Asked(val key: String, val from: Int, val to: Int, val allTags: Boolean = false, val done: DoneKind = DoneKind.All)

    /** Set for a new key (the look's thread) and moved by [window] (the main thread) only while that key is current. */
    private val asked = AtomicReference<Asked?>(null)

    /**
     * View options' Column width while its slider is dragged (dp), null otherwise: only the
     * columns follow it; the look (whose width the core applies, [ListOptions.columnWidth]) takes
     * it once the drag ends ([setColumnWidth]), and it's dropped when the core's model has it.
     */
    private val _columnWidth = MutableStateFlow<Int?>(null)
    val columnWidth: StateFlow<Int?> = _columnWidth.asStateFlow()

    /** The slider's value as it's dragged, within the web's range: shown, not kept. */
    // @feature:board.column-width
    fun dragColumnWidth(width: Int) {
        _columnWidth.value = width.coerceIn(MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH)
    }

    /** The drag's end: [width] becomes this list's own on this device (the look's `columnWidth`). */
    // @feature:board.column-width
    fun setColumnWidth(width: Int) {
        val w = width.coerceIn(MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH)
        val look = _look.value ?: return
        // Already the look's: its model has it.
        if (look.columnWidth == w) {
            _columnWidth.value = null
            return
        }
        _columnWidth.value = w
        setLook(look.copy(columnWidth = w))
    }

    /** The view it had before it became a shopping list, and whether the core's model says it's one by now. */
    private data class Regrouped(val before: ViewConfig, val set: ViewConfig, val seen: Boolean = false)

    private val regrouped = AtomicReference<Regrouped?>(null)

    init {
        // Past midnight, the core works the list out again: its routines check in on the new day.
        viewModelScope.tickAtDayEnd(screens, _state.map { (it as? ScreenState.Ready)?.model?.nextDayAt })
        // @feature:views.page-filter
        viewModelScope.launch(io) { tasksAdded.collect(::keepAdded) }
        viewModelScope.launch(io) {
            _folded.value = store.folded()
            val stored = store.deviceLook(listId)
            // What was typed before the look was read (a restored filter field) isn't dropped.
            _look.value = stored.withQuery(typed)
        }
        // Use for new lists on another list (this one kept open behind it) re-keys this one too.
        viewModelScope.launch(io) {
            store.defaultViews.collect { view -> _look.update { it?.copy(defaultView = view) } }
        }
        // @feature:tasks.subtask-fold
        viewModelScope.launch(io) {
            store.foldedSubtaskChanges.collect { ids -> _look.update { it?.copy(foldedSubtasks = ids) } }
        }
        viewModelScope.launch(io) {
            store.defaultColumnWidths.collect { w -> _look.update { it?.copy(defaultColumnWidth = w) } }
        }
        viewModelScope.launch(Dispatchers.Default) {
            look.filterNotNull().collectLatest { look ->
                val changes = MutableStateFlow(0L)
                // A new key has no model yet: the last one stays until the core's arrives. After that, nothing is the core closing.
                var published = false
                val key = listKey(listId, look)
                // Asked before it's shown, so the core's first model is a window already: around
                // the rows of the last look (a new look keeps the page where it was scrolled).
                val last = asked.get()
                val first = last?.copy(key = key) ?: Asked(key, 0, FIRST)
                asked.set(first)
                send(first)
                val watch = screens.watch(key) { changes.update { it + 1 } }
                try {
                    // Whether this key's own model says it's a board (null until it has one).
                    val isBoard = MutableStateFlow<Boolean?>(null)
                    coroutineScope {
                        if (boards) launch { boardOf(look, isBoard) }
                        changes.collectLatest { published = read(look, published, isBoard) || published }
                    }
                } finally {
                    watch.close()
                }
            }
        }
    }

    /**
     * While [look]'s own list model says it's a board ([isBoard]), shows the core's board screen
     * for [look] and reads it into [board]; the last board stays until a new look's arrives, as
     * the list's model does.
     */
    private suspend fun boardOf(look: ListLook, isBoard: StateFlow<Boolean?>) {
        isBoard.filterNotNull().distinctUntilChanged().collectLatest { board ->
            // Not a board: none is read, and none from before shows when it's one again.
            if (!board) {
                _board.value = ScreenState.Loading
                return@collectLatest
            }
            val key = boardKey(listId, look)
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
                else -> ScreenState.Ready(BoardModel.parse(json))
            }
        } catch (e: JSONException) {
            Log.w("EnsydoScreen", "a board's model didn't parse: ${e::class.simpleName}")
            ScreenState.Failed
        }
    }

    /**
     * View options' List, Board or Notebook (its preset: `notebooks.ts` `presetLook`), for this list
     * on this device, and on the user's other devices (6zRmgfRH: the core's `setListLayout` keeps
     * it in their own records; grouping, sorting and the rest stay this device's).
     */
    // @feature:views.layout-sync
    fun setLayout(layout: String) {
        val look = _look.value ?: return
        setLook(look.withPreset(layout))
        lists("setListLayout") { put("id", listId).put("layout", layout) }
    }

    /** Reads the model of [look]'s key into [state]; true when it had one. */
    private fun read(look: ListLook, published: Boolean, isBoard: MutableStateFlow<Boolean?>? = null): Boolean {
        val json = screens.read(listKey(listId, look))?.let(::JSONObject)
        val kind = json?.optString("screen")
        _state.value = try {
            when (kind) {
                null -> if (published) ScreenState.Loading else _state.value
                "loading" -> _state.value
                "missing" -> ScreenState.Missing.also { isBoard?.value = false }
                else -> ScreenState.Ready(ListModel.parse(requireNotNull(json))).also {
                    StartMarks.mark("model")
                    isBoard?.value = it.model.board
                    shoppingSeen(it.model)
                    // The core applies the width the drag ended on: the columns follow its model again.
                    _columnWidth.compareAndSet(it.model.options.columnWidth, null)
                    // A whole model: the core didn't have the window (it opened anew, or the ask
                    // went before it was there): ask again.
                    val a = asked.get()
                    if (!it.model.windowed && a != null && a.key == listKey(listId, look)) send(a)
                }
            }
        } catch (e: JSONException) {
            Log.w("EnsydoScreen", "a list's model didn't parse: ${e::class.simpleName}")
            ScreenState.Failed
        }
        return kind != null && kind != "loading"
    }

    /**
     * The page shows the core's items [lo] to before [hi]: when the window read doesn't hold
     * them with [SLACK] to spare, asks for one [AROUND] them. On the main thread: it only sends.
     */
    fun window(lo: Int, hi: Int) {
        val a = asked.get() ?: return
        val count = ((_state.value as? ScreenState.Ready)?.model?.count ?: return).coerceAtLeast(0)
        // (One far wider than the screen, read to find a task in, isn't kept: every change would write it all.)
        val wide = minOf(count, a.to) - a.from > hi - lo + WIDE
        if (!wide && a.from <= maxOf(0, lo - SLACK) && a.to >= minOf(count, hi + SLACK)) return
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

    /** Sets the look and keeps it on the device (the defaults are kept apart, once for every list). */
    fun setLook(next: ListLook) {
        _look.value = next
        viewModelScope.launch(io) { store.saveLook(listId, next.copy(filter = null, defaultView = null, defaultColumnWidth = null, foldedSubtasks = emptyList())) }
    }

    /**
     * The Completed chip's next stop, from the stored look (so quick taps still go round). A board
     * shows its done tasks or not, and keeps the list layout's place for them.
     */
    fun cycleDone() {
        val look = _look.value ?: return
        val board = (_state.value as? ScreenState.Ready)?.model?.board == true
        setLook(if (board) look.copy(showDone = look.showDone != true) else look.withDoneMode(look.doneMode.next()))
    }

    fun setDoneMode(mode: DoneMode) {
        val look = _look.value ?: return
        setLook(look.withDoneMode(mode))
    }

    fun reset() {
        val look = _look.value ?: return
        setLook(look.reset())
    }

    /** A View options choice: the full config, on top of the view type the list shows with (picked on another device, perhaps). */
    fun setView(view: ViewConfig) {
        val look = _look.value ?: return
        val shown = (_state.value as? ScreenState.Ready)?.model?.let { look.shownAs(it.board, it.notebook) } ?: look
        setLook(shown.copy(view = view))
    }

    /**
     * ⋮'s Shopping list. Its groups are sections, so a list grouped another way shows its
     * sections from now on; its Undo puts the earlier view back ([shoppingSeen]).
     */
    // @feature:lists.shopping
    fun setShopping(on: Boolean) {
        val view = (_state.value as? ScreenState.Ready)?.model?.options?.view
        regrouped.set(null)
        if (on && view != null && view.group != SECTIONS) {
            val set = view.copy(group = SECTIONS)
            regrouped.set(Regrouped(view, set))
            setView(set)
        }
        lists("setShopping") { put("id", listId).put("on", on) }
    }

    /** One of "You often buy": on the list again, under its group. */
    // @feature:lists.shopping
    fun buyAgain(title: String) = lists("buyAgain") { put("list", listId).put("title", title) }

    /** The core's model says whether it's a shopping list: no longer one, it's grouped as before, unless that was changed since. */
    private fun shoppingSeen(model: ListModel) {
        val r = regrouped.get() ?: return
        if (model.shopping) {
            regrouped.compareAndSet(r, r.copy(seen = true))
        } else if (r.seen && regrouped.compareAndSet(r, null) && model.options.view == r.set) {
            setView(r.before)
        }
    }

    /** A section heading's ⋯ Rename: the core's `lists` `renameSection` (it trims). */
    fun renameSection(id: String, name: String) = lists("renameSection") { put("id", id).put("name", name) }

    /** Its Move up or down: the core puts it between its neighbours that way. */
    fun moveSection(id: String, up: Boolean) = lists("moveSection") { put("id", id).put("up", up) }

    /**
     * A board column's ⋯ Add section left ([before]) or right of [beside], or the board's + Add
     * section at the end (null): the core's `addSection`, named [name] (the web's `add_section`);
     * its new id comes back in [added].
     */
    fun addSection(beside: String?, before: Boolean, name: String) =
        lists("addSection") { put("list", listId).put("name", name).put("beside", beside).put("before", before) }

    /** Sections an `addSection` made: the page opens one of its own for renaming. */
    val added: Flow<String?> = screens.sectionsAdded

    /** Its Delete: to the trash; its tasks stay in the list. */
    fun deleteSection(id: String) = lists("deleteSection") { put("id", id) }

    private fun lists(event: String, fields: JSONObject.() -> JSONObject) {
        val at = System.currentTimeMillis()
        screens.send { JSONObject().put("feature", "lists").put("event", event).put("now", at).fields() }
    }

    /** A filter chip's choice (for the session: [ListStore] doesn't keep it). */
    fun setFilter(change: (ListFilter) -> ListFilter) {
        val look = _look.value ?: return
        val next = change(look.filter ?: ListFilter())
        setLook(look.copy(filter = next.takeIf { !it.isEmpty }))
    }

    /**
     * What's typed in the page filter: it rides in the look's filter, as the chips' choices do,
     * and isn't kept on the device (nor written there on each keystroke).
     */
    // @feature:views.page-filter
    fun setQuery(query: String) {
        typed = query
        _look.update { look -> look?.withQuery(query) }
    }

    /** Task [id] was added (anywhere): shown while the filter's on, though it may not match ([ListLook.withAdded]). */
    // @feature:views.page-filter
    fun keepAdded(id: String) {
        _look.update { look -> look?.withAdded(id) }
    }

    /**
     * View options' Reset (`model.svelte.ts` `resetLook`): the look's view set to what the core
     * said ([ListOptions.reset]), or cleared, and a board's own column width cleared.
     */
    fun resetView(reset: ViewConfig?) {
        val look = _look.value ?: return
        _columnWidth.value = null
        setLook(look.copy(view = reset, columnWidth = null))
    }

    /**
     * Use for new lists: the options as they apply ([ListOptions.view]) become this device's
     * defaults for lists, and a board's own column width this device's for boards.
     */
    fun useForNewLists(view: ViewConfig) {
        val look = _look.value ?: return
        val board = (_state.value as? ScreenState.Ready)?.model?.board == true
        val width = look.columnWidth?.takeIf { board }
        _look.value = look.copy(defaultView = view, defaultColumnWidth = width ?: look.defaultColumnWidth)
        viewModelScope.launch(io) {
            store.saveDefaultView(view)
            width?.let(store::saveDefaultColumnWidth)
        }
    }

    /** Folds task [id]'s subtasks away, or unfolds them (`subtaskInfo`'s `ontoggle`): for every list, on this device. */
    // @feature:tasks.subtask-fold
    fun toggleSubtasks(id: String) {
        val look = _look.value ?: return
        val fold = id !in look.foldedSubtasks
        _look.value = look.copy(foldedSubtasks = if (fold) look.foldedSubtasks + id else look.foldedSubtasks - id)
        // ([io] is one at a time: a fold and an unfold right after it are saved in that order.)
        viewModelScope.launch(io) { store.setSubtasksFolded(id, fold) }
    }

    /**
     * Before task [id] is shown in the list (a move's "Show in list"): its folded parents' subtasks
     * unfold, so its row is there (`navigation.svelte.ts` `unfoldFor`). Its parents come from its card.
     */
    // @feature:tasks.subtask-fold
    fun unfoldFor(id: String) {
        if (_look.value?.foldedSubtasks.isNullOrEmpty()) return
        viewModelScope.launch(io) {
            var at = id
            repeat(MAX_DEPTH) {
                val parent = parentOf(at) ?: return@launch
                if (parent in _look.value?.foldedSubtasks.orEmpty()) {
                    _look.update { it?.copy(foldedSubtasks = it.foldedSubtasks - parent) }
                    store.setSubtasksFolded(parent, false)
                }
                at = parent
            }
        }
    }

    /** Task [id]'s parent, from its card (the core's `{"screen":"task"}`); none for a task that isn't a subtask. */
    private suspend fun parentOf(id: String): String? {
        val key = JSONObject().put("screen", "task").put("id", id).toString()
        val changed = Channel<Unit>(Channel.CONFLATED)
        val watch = screens.watch(key) { changed.trySend(Unit) }
        return try {
            withTimeoutOrNull(PARENT_MS) {
                var card: String? = null
                while (card == null) { changed.receive(); card = screens.read(key) }
                cardParent(card)
            }
        } finally {
            watch.close()
        }
    }

    fun toggleFold(key: String) {
        val on = key !in _folded.value
        _folded.update { if (on) it + key else it - key }
        viewModelScope.launch(io) { store.setFolded(key, on) }
    }
}

/** The first window: a phone's screens of rows, and some. */
private const val FIRST = 60

/** Asks for the items [from] to before [to] of the long screen [key], with [allTags] every tag its filter offers and the [done] kind of its completed tasks; before it's shown, so its first model is a window already. */
internal fun listWindow(key: String, from: Int = 0, to: Int = FIRST, allTags: Boolean = false, done: DoneKind = DoneKind.All): JSONObject =
    JSONObject().put("feature", "screens").put("event", "window")
        .put("key", JSONObject(key)).put("from", from).put("to", to).put("allTags", allTags).put("done", done.id)

/** How far past the rows shown a window reads, and how close they may come to its edge. */
private const val AROUND = 40
private const val SLACK = 10

/** How many more rows than are shown a window may hold and stay. */
private const val WIDE = 4 * AROUND

/** How many parents up [ListViewModel.unfoldFor] looks, and how long it waits for each one's card. */
private const val MAX_DEPTH = 32
private const val PARENT_MS = 2000L

/** The grouping by the list's own sections (the core's `Grouping`). */
private const val SECTIONS = "section"
