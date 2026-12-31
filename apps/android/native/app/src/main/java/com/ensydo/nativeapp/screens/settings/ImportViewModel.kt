package com.ensydo.nativeapp.screens.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** Reading a Todoist account with a token (blocking): [TodoistFetch.read], a fake in tests. */
fun interface TodoistReader {
    fun read(token: String): JSONObject
}

/** Why a Todoist read failed: the token refused, Todoist's answer ([status]), or Todoist not reached (null). */
@androidx.compose.runtime.Immutable
data class TodoistFailed(val refused: Boolean, val status: Int? = null)

/**
 * Settings › Import (PastedImport.svelte, TodoistImport.svelte): what's pasted, read by the core
 * as it's typed (its `import_pasted` reader); a Todoist account read straight from Todoist with the
 * token typed (never kept here: only the call that reads it has it), and what the core finds in it.
 * Importing is the core's `import` events (DR-2); [run] follows them.
 */
@OptIn(FlowPreview::class)
class ImportViewModel(
    private val screens: ScreenSource,
    val run: ImportRun,
    private val todoist: TodoistReader = TodoistReader { TodoistFetch.read(it) },
) : ViewModel() {
    private val _text = MutableStateFlow("")
    val text: StateFlow<String> = _text.asStateFlow()
    private val _pasted = MutableStateFlow<PastedPreview?>(null)
    val pasted: StateFlow<PastedPreview?> = _pasted.asStateFlow()

    private val _reading = MutableStateFlow(false)
    val reading: StateFlow<Boolean> = _reading.asStateFlow()
    private val _failed = MutableStateFlow<TodoistFailed?>(null)
    val failed: StateFlow<TodoistFailed?> = _failed.asStateFlow()
    private val _found = MutableStateFlow<TodoistFound?>(null)
    val found: StateFlow<TodoistFound?> = _found.asStateFlow()

    /** A file's import (TickTick, Google Tasks, .ics). */
    val files = FileImporter(screens, run, viewModelScope)

    /** Google Keep's. */
    val keep = KeepImporter(screens, run, viewModelScope)

    override fun onCleared() = keep.close()

    /** The account read, as the core's `todoist` event takes it; dropped once imported. */
    private var account: JSONObject? = null

    /** The text a pasted import was sent with: it goes from the field once that import ended without an error, so a failed one can be tried again. */
    private var sentText: String? = null

    init {
        viewModelScope.launch(Dispatchers.Default) {
            _text.debounce(PREVIEW_MS).collectLatest { text ->
                _pasted.value = if (text.isBlank()) {
                    null
                } else {
                    screens.importPasted(JSONObject().put("text", text).put("now", System.currentTimeMillis()).toString())
                        ?.let { PastedPreview.parse(JSONObject(it)) }
                }
            }
        }
        viewModelScope.launch {
            run.ended.collect { e ->
                val sent = sentText
                if (e == null || e.source != PASTED || sent == null) return@collect
                sentText = null
                if (e.error == null && _text.value == sent) {
                    _text.value = ""
                    _pasted.value = null
                }
            }
        }
    }

    fun type(text: String) {
        _text.value = text
        run.clear(PASTED)
    }

    /** Pasted text into list [target] (null: a new one named [name]), which [into] names. */
    fun importPasted(target: String?, name: String, into: String) {
        val count = _pasted.value?.count ?: return
        if (count == 0 || run.running.value != null) return
        val text = _text.value
        val now = System.currentTimeMillis()
        sentText = text
        run.start(PASTED, count, into)
        screens.send {
            JSONObject().put("feature", "import").put("event", "pasted").put("now", now).put("text", text)
                .put("target", target ?: JSONObject.NULL).put("name", name)
        }
    }

    /** Reads the account [token] opens; [onRead]: it was (the field empties, as the web's). */
    fun readTodoist(typed: String, onRead: () -> Unit) {
        val token = typed.trim()
        if (token.isEmpty() || _reading.value) return
        _reading.value = true
        _failed.value = null
        _found.value = null
        account = null
        run.clear(TODOIST)
        viewModelScope.launch {
            try {
                val (data, found) = withContext(Dispatchers.IO) {
                    val data = todoist.read(token)
                    val input = JSONObject().put("data", data).put("now", System.currentTimeMillis()).toString()
                    data to screens.importTodoist(input)?.let { TodoistFound.parse(JSONObject(it)) }
                }
                onRead()
                account = data
                _found.value = found
            } catch (e: TodoistAuthException) {
                _failed.value = TodoistFailed(refused = true)
            } catch (e: TodoistStatusException) {
                _failed.value = TodoistFailed(refused = false, status = e.status)
            } catch (e: Exception) {
                // Never its message: a header's error carries the token.
                _failed.value = TodoistFailed(refused = false)
            } finally {
                _reading.value = false
            }
        }
    }

    /** What was read becomes lists here (the merge choice isn't in this app yet: a name that clashes keeps both, the web's default). */
    fun importTodoist() {
        val data = account ?: return
        val found = _found.value ?: return
        if (run.running.value != null) return
        val now = System.currentTimeMillis()
        run.start(TODOIST, found.tasks)
        screens.send {
            JSONObject().put("feature", "import").put("event", "todoist").put("now", now).put("data", data).put("merge", JSONArray())
        }
        account = null
        _found.value = null
    }

    companion object {
        const val PASTED = "pasted"
        const val TODOIST = "todoist"
        private const val PREVIEW_MS = 150L
    }
}
