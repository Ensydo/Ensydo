package com.ensydo.nativeapp.screens.smart

import android.util.Log
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.list.ViewConfig
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicReference

/** Where a smart view's look is kept: [store], under [view]. */
class KeptLook(val store: SmartLookStore, val view: SmartView)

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
) {
    /** One at a time, so the last write is the one that stays. */
    private val io = io.limitedParallelism(1)

    /** The look, null until read from the device. */
    private val _look = MutableStateFlow(if (kept == null) ListLook() else null)
    val look: StateFlow<ListLook?> = _look.asStateFlow()

    private val _state = MutableStateFlow<ScreenState<T>>(ScreenState.Loading)
    val state: StateFlow<ScreenState<T>> = _state.asStateFlow()

    /** What's typed in the page filter, kept apart so a keystroke before the look is read isn't lost. */
    @Volatile private var typed = ""

    /** The key shown now and the window asked of it (the core's items, from to before to). */
    private class Asked(val key: String, val from: Int, val to: Int)

    /** Set for a new key (the look's thread) and moved by [window] (the main thread) only while that key is current. */
    private val asked = AtomicReference<Asked?>(null)

    init {
        // What was typed before the look was read (a restored filter field) isn't dropped.
        if (kept != null) scope.launch(this.io) { _look.value = kept.store.look(kept.view).withQuery(typed) }
        // @feature:views.page-filter
        scope.launch(this.io) { tasksAdded.collect(::keepAdded) }
        scope.launch(Dispatchers.Default) {
            _look.filterNotNull().map(keyOf).distinctUntilChanged().collectLatest { key ->
                val last = asked.get()
                val first = Asked(key, last?.from ?: 0, last?.to ?: FIRST)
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
        val next = Asked(a.key, maxOf(0, lo - AROUND), hi + AROUND)
        // A new look's key came meanwhile: this was the old one's (the new key reads around it).
        if (asked.compareAndSet(a, next)) send(next)
    }

    private fun send(a: Asked) {
        screens.send {
            JSONObject().put("feature", "screens").put("event", "window")
                .put("key", JSONObject(a.key)).put("from", a.from).put("to", a.to)
        }
    }

    /** Sets the look and keeps it on the device (without its filter: the session's). */
    fun setLook(next: ListLook) {
        _look.value = next
        kept?.let { k -> scope.launch(io) { k.store.saveLook(k.view, next.copy(filter = null)) } }
    }

    /** A View options choice: the full config; null (Reset) clears it, the core's defaults for the view apply. */
    fun setView(view: ViewConfig?) {
        val look = _look.value ?: return
        setLook(look.copy(view = view))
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
