package com.ensydo.nativeapp.core

import android.content.Context
import android.util.Log
import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/** The stores this phone has lost the key to ([Aside]), as the screens show them. */
@Immutable
data class LostData(
    val stores: List<Aside.Lost> = emptyList(),
    /** Their page is in the start screen's place. */
    val page: Boolean = false,
    /** One that was to come back couldn't be brought back now: nothing opens before the person says how to go on. */
    val failed: Boolean = false,
    val busy: Boolean = false,
    /** Why the last tap on the store [Problem.n] did nothing. */
    val problem: Problem? = null,
    /** How the way back after a log-in ended, when there's something to say. */
    val said: Aside.Said? = null,
) {
    @Immutable
    data class Problem(val n: Int, val kind: Kind)

    /** Some were only set aside, with their key ([Aside.setAside]): nothing says "lost" over them all. */
    val kept get() = stores.any { it.kept }

    enum class Kind { Wrong, Closed, Occupied, Failed }
}

/** [LostData] and the person's taps on it. */
// @feature:app.lost-key
class LostStores(private val app: Context, private val scope: CoroutineScope) {
    private val _state = MutableStateFlow(LostData())
    val state: StateFlow<LostData> = _state

    private val looking = Mutex()

    /** Reads which there are. [start]: the page comes up by itself for one still in place. */
    suspend fun look(start: Boolean = false) {
        // One at a time: an older read never lands over a newer one.
        looking.withLock {
            val found = withContext(Dispatchers.IO) { runCatching { Aside.list(app) }.getOrDefault(emptyList()) }
            _state.update { it.copy(stores = found, page = if (start) found.any { s -> s.n == 0 } else it.page && (it.failed || found.isNotEmpty())) }
        }
        withContext(Dispatchers.IO) { runCatching { Aside.sweep(app) } }
    }

    /** What a start's [Aside.begin] had to say. */
    fun began(said: Aside.Said?) {
        _state.update { it.copy(failed = said == Aside.Said.Failed, page = said == Aside.Said.Failed, said = said?.takeIf { s -> s != Aside.Said.Failed }, busy = false, problem = null) }
    }

    fun show() = _state.update { it.copy(page = true, problem = null) }

    fun hide() = _state.update { if (it.busy || it.failed) it else it.copy(page = false, problem = null) }

    fun heard() = _state.update { it.copy(said = null) }

    /** A local profile's recovery key: [then] once its store is back in place. */
    fun open(n: Int, typed: String, then: suspend () -> Unit) = act(n) {
        val (came, at) = withContext(Dispatchers.IO) { Aside.open(app, n, typed) }
        when (came) {
            Aside.Came.Back -> {
                then()
                null
            }
            Aside.Came.Wrong -> LostData.Problem(at, LostData.Kind.Wrong)
            Aside.Came.Closed -> LostData.Problem(at, LostData.Kind.Closed)
            Aside.Came.Occupied -> LostData.Problem(at, LostData.Kind.Occupied)
        }
    }

    /** Deleted for good: they were asked. */
    fun delete(n: Int) = act(n) {
        withContext(Dispatchers.IO) { Aside.remove(app, n) }
        null
    }

    /** After a way back that failed: another try, or on without it; [then] the app starts. */
    fun goOn(again: Boolean, then: suspend () -> Unit) = act(0) {
        withContext(Dispatchers.IO) { if (again) Aside.again(app) else Aside.without(app) }
        then()
        null
    }

    private fun act(n: Int, what: suspend () -> LostData.Problem?) {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true, problem = null) }
        scope.launch {
            // Not cut off between two of its steps by a closed screen: the next start would only have to end it.
            val problem = withContext(NonCancellable) {
                try {
                    what()
                } catch (e: Exception) {
                    Log.w("EnsydoAside", "a tap failed: ${e::class.simpleName}")
                    LostData.Problem(n, LostData.Kind.Failed)
                }
            }
            look()
            _state.update { it.copy(busy = false, problem = problem) }
        }
    }
}
