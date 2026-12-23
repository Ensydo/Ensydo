package com.ensydo.nativeapp.screens.area

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.list.areaBoardKey
import com.ensydo.nativeapp.screens.tickAtDayEnd
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject

/**
 * Area [id]'s board (the core's area board screen), read while the area is laid out as one. Its
 * page in the List layout is its list page ([com.ensydo.nativeapp.screens.list.ListViewModel] over
 * the core's list screen of the area: its own tasks, then its lists'), which also keeps its look:
 * [looks] is that look and [shown] whether that page's model says it's a board.
 */
class AreaViewModel(
    private val screens: ScreenSource,
    private val id: String,
    looks: Flow<ListLook?>,
    shown: Flow<Boolean>,
) : ViewModel() {
    private val _board = MutableStateFlow<ScreenState<AreaBoardModel>>(ScreenState.Loading)

    /** The area's board, read only while it's laid out as one. */
    val board: StateFlow<ScreenState<AreaBoardModel>> = _board.asStateFlow()

    init {
        // @feature:areas.board
        // The board's routines check in on its day: the core is ticked when it ends.
        viewModelScope.tickAtDayEnd(screens, _board.map { (it as? ScreenState.Ready)?.model?.nextDayAt })
        viewModelScope.launch(Dispatchers.Default) {
            combine(looks, shown) { look, on -> look?.takeIf { on } }.distinctUntilChanged().collectLatest { look ->
                // Not a board: none is read, and none from before shows when it's one again.
                if (look == null) {
                    _board.value = ScreenState.Loading
                    return@collectLatest
                }
                val key = areaBoardKey(id, look)
                val changes = MutableStateFlow(0L)
                val watch = screens.watch(key) { changes.update { it + 1 } }
                try {
                    changes.collectLatest { read(key) }
                } finally {
                    watch.close()
                }
            }
        }
    }

    private fun read(key: String) {
        val json = screens.read(key)?.let(::JSONObject)
        _board.value = try {
            when (json?.optString("screen")) {
                // A new look's key has no model yet: the last one stays until the core's arrives.
                null, "loading" -> _board.value
                "missing" -> ScreenState.Missing
                else -> ScreenState.Ready(AreaBoardModel.parse(json))
            }
        } catch (e: JSONException) {
            Log.w("EnsydoScreen", "an area's board didn't parse: ${e::class.simpleName}")
            ScreenState.Failed
        }
    }
}
