package com.ensydo.nativeapp.screens.filters

import android.util.Log
import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import com.ensydo.nativeapp.TaskRow.Companion.text
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.listGlyph
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/*
 * The saved filter editor (the core's `screens/filter_editor.rs`): the core keeps the rules. The
 * shell holds the draft it gave (its JSON, as is) while the editor is open, sends it back with
 * each tap and draws what comes back; the name is what's typed, put into the draft on Save.
 */

/** The draft, as the shell reads it: what's drawn, and its JSON to send back. */
@Immutable
data class FilterDraft(
    val json: String,
    /** A new filter, not one being edited. */
    val creating: Boolean,
    val name: String,
    /** As stored; null for the default. */
    val icon: String?,
    val tagsAll: Boolean,
    /** 0 (none) to 3 (high). */
    val priorities: List<Int>,
    /** `open`, `done`, `wontdo` or `all`. */
    val status: String,
)

/** A tag's chip. */
@Immutable
data class TagPick(val tag: String, val on: Boolean)

/** A list's chip. */
@Immutable
data class ListPick(val id: String, val name: String, val inbox: Boolean, val icon: ListGlyph, val color: String?, val on: Boolean)

/** A date's chip (`overdue`, `today`, `tomorrow`, `next7`, `later`, `any` or `none`). */
@Immutable
data class DatePick(val date: String, val on: Boolean)

/** An assignee's chip ([who]: `me` or `none`): off (null), only theirs (`in`), or all but theirs (`out`). */
@Immutable
data class AssigneePick(val who: String, val pick: String?)

/** What the editor shows (the core's `Editor`). */
@Immutable
data class FilterEditorModel(
    val draft: FilterDraft,
    val nameMax: Int,
    val icon: ListGlyph,
    val tags: List<TagPick>,
    /** Any or All of the tags is asked. */
    val asksAll: Boolean,
    val lists: List<ListPick>,
    val start: List<DatePick>,
    val deadline: List<DatePick>,
    val assignees: List<AssigneePick>,
) {
    companion object {
        fun parse(j: JSONObject): FilterEditorModel {
            val d = j.getJSONObject("draft")
            return FilterEditorModel(
                draft = FilterDraft(
                    json = d.toString(),
                    creating = d.text("id") == null,
                    name = d.getString("name"),
                    icon = d.text("icon"),
                    tagsAll = d.getBoolean("tagsAll"),
                    priorities = d.getJSONArray("priorities").let { a -> List(a.length(), a::getInt) },
                    status = d.getString("status"),
                ),
                nameMax = j.getInt("nameMax"),
                icon = listGlyph(j.getJSONObject("icon")),
                tags = j.getJSONArray("tags").map { TagPick(it.getString("tag"), it.getBoolean("on")) },
                asksAll = j.getBoolean("asksAll"),
                lists = j.getJSONArray("lists").map {
                    ListPick(
                        it.getString("id"),
                        it.getString("name"),
                        it.getBoolean("inbox"),
                        listGlyph(it.getJSONObject("icon")),
                        it.text("color"),
                        it.getBoolean("on"),
                    )
                },
                start = dates(j.getJSONArray("start")),
                deadline = dates(j.getJSONArray("deadline")),
                assignees = j.getJSONArray("assignees").map { AssigneePick(it.getString("who"), it.text("pick")) },
            )
        }

        private fun dates(a: JSONArray) = a.map { DatePick(it.getString("date"), it.getBoolean("on")) }

        private fun <T> JSONArray.map(of: (JSONObject) -> T): List<T> = List(length()) { of(getJSONObject(it)) }
    }
}

/** One tap, as the core's `Change`; built off the main thread. */
typealias FilterChange = () -> JSONObject

/** The taps the editor sends. */
object FilterChanges {
    private fun change(kind: String, more: JSONObject.() -> Unit): FilterChange = { JSONObject().put("change", kind).apply(more) }

    fun tag(tag: String) = change("tag") { put("tag", tag) }
    fun tagsAll(all: Boolean) = change("tagsAll") { put("all", all) }
    fun list(id: String) = change("list") { put("id", id) }
    fun priority(priority: Int) = change("priority") { put("priority", priority) }

    /** [rule]: `start` or `deadline`. */
    fun date(rule: String, date: String) = change("date") { put("rule", rule).put("date", date) }
    fun assignee(who: String) = change("assignee") { put("who", who) }
    fun status(status: String) = change("status") { put("status", status) }
    fun icon(icon: String?) = change("icon") { put("icon", icon ?: JSONObject.NULL) }
}

/**
 * The editor while it's open on filter [id] (null: a new one): the core's editor in [state] (null
 * until it has one), each tap applied by the core, one after another off the main thread; [save]
 * sends the draft.
 */
class FilterEditorViewModel(private val screens: ScreenSource, id: String?) : ViewModel() {
    private val _state = MutableStateFlow<FilterEditorModel?>(null)
    val state: StateFlow<FilterEditorModel?> = _state.asStateFlow()
    private val _gone = MutableStateFlow(false)

    /** The filter isn't there (deleted elsewhere): the editor has nothing to edit. */
    val gone: StateFlow<Boolean> = _gone.asStateFlow()

    /** One at a time, in the order tapped: each change starts from the one before. */
    @OptIn(ExperimentalCoroutinesApi::class)
    private val one = Dispatchers.Default.limitedParallelism(1)

    /** The changes and the save, in that line. Not the view model's own scope: a save tapped goes through though the sheet closes first. */
    private val work = CoroutineScope(one)

    /** Save was tapped: once is enough (a second tap would make a second filter). On the main thread. */
    private var saving = false

    override fun onCleared() {
        if (!saving) work.cancel()
    }

    init {
        work.launch {
            _gone.value = !ask(JSONObject().put("op", "start").put("id", id ?: JSONObject.NULL))
        }
    }

    /** Applies [change] to the draft. */
    fun change(change: FilterChange) {
        work.launch {
            val draft = _state.value?.draft ?: return@launch
            ask(JSONObject().put("op", "change").put("draft", JSONObject(draft.json)).put("change", change()))
        }
    }

    /** Saves the draft with the [name] as typed, after the taps before it, then runs [then] on the main thread. */
    fun save(name: String, then: () -> Unit = {}) {
        if (saving) return
        saving = true
        val now = System.currentTimeMillis()
        work.launch {
            _state.value?.draft?.let { draft ->
                screens.send {
                    JSONObject().put("feature", "lists").put("event", "saveFilter").put("now", now)
                        .put("draft", JSONObject(draft.json).put("name", name))
                }
            }
            withContext(Dispatchers.Main) { then() }
        }
    }

    /** Shows the core's answer to [input]; false when it has none. */
    private fun ask(input: JSONObject): Boolean {
        val out = screens.filterEditor(input.toString()) ?: return false
        try {
            _state.value = FilterEditorModel.parse(JSONObject(out))
        } catch (e: JSONException) {
            Log.w(TAG, "the filter editor didn't parse: ${e::class.simpleName}")
        }
        return true
    }

    private companion object {
        const val TAG = "EnsydoFilterEditor"
    }
}
