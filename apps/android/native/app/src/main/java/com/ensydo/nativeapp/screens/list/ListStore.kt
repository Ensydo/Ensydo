package com.ensydo.nativeapp.screens.list

import android.content.Context
import com.ensydo.nativeapp.core.SyncNote
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.emptyFlow
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * What the device keeps per list: its [ListLook] (the web's `ensydo:list-looks`) and which
 * sections are folded (`lists.collapsed`), and once for all lists the View options Use for new
 * lists chose (`ensydo:list-defaults`, and a board's column width, `ensydo:board-column-w`). All read and write disk: never call these on the main
 * thread.
 */
interface ListStore {
    fun look(listId: String): ListLook
    fun saveLook(listId: String, look: ListLook)

    /** This device's View options for lists that chose none; null: the core's (by section). */
    fun defaultView(): ViewConfig?
    /** Saves them and tells [defaultViews]. */
    fun saveDefaultView(view: ViewConfig)

    /** Each new [defaultView] once saved: every open list re-keys with it (Use for new lists on another list). */
    val defaultViews: SharedFlow<ViewConfig>
    fun folded(): Set<String>
    fun saveFolded(keys: Set<String>)

    /**
     * Folds [key] (or unfolds it) in the folded keys as saved now: the list pages and Today
     * (`habits:today`) share them, so one's change never drops another's.
     */
    fun setFolded(key: String, folded: Boolean) {
        val now = folded()
        saveFolded(if (folded) now + key else now - key)
    }

    /** Each group folded or unfolded, for the other open pages ([KeptFolds]); null: each page for itself. */
    val foldTaps: MutableSharedFlow<FoldTap>? get() = null

    /** This device's column width for boards that chose none (dp); null: the core's. */
    fun defaultColumnWidth(): Int? = null
    /** Saves it and tells [defaultColumnWidths]. */
    fun saveDefaultColumnWidth(width: Int) {}

    /** Each new [defaultColumnWidth] once saved: every open list re-keys with it. */
    val defaultColumnWidths: Flow<Int> get() = emptyFlow()

    /** The lists this device shows as notebooks (their look's [ListLook.notebook]): what's added or moved into one is a note. */
    // @feature:notes.notebook
    fun notebooks(): List<String> = emptyList()

    /** The tasks whose subtasks are folded on this device, for every list (the web's `ensydo:folded-subtasks`). */
    // @feature:tasks.subtask-fold
    fun foldedSubtasks(): List<String> = emptyList()

    /** The view types chosen on this device before they synced, by list ([ListLook.viewType]): carried over once (6zRmgfRH). */
    // @feature:views.layout-sync
    fun viewTypes(): Map<String, String> = emptyMap()

    /**
     * Whether [viewTypes] were carried over already: once per device, like the looks they come
     * from, by the first account that syncs here (they don't say whose they were: another
     * account on this device carries none over, its lists only show them here).
     */
    // @feature:views.layout-sync
    fun viewTypesMoved(): Boolean = true

    /** Notes [viewTypesMoved]: only once the core wrote them ([viewTypesMoveEnded]). */
    fun noteViewTypesMoved() {}
    /** Folds task [id]'s subtasks (or unfolds them) in those saved now, and tells [foldedSubtaskChanges]. */
    fun setSubtasksFolded(id: String, folded: Boolean) {}

    /** Each change of [foldedSubtasks] once saved: every open list re-keys with it. */
    val foldedSubtaskChanges: Flow<List<String>> get() = emptyFlow()
}

/** List [listId]'s look as its page starts with it: this device's defaults for lists travel in every list's look (the core measures against them). */
fun ListStore.deviceLook(listId: String): ListLook =
    look(listId).copy(defaultView = defaultView(), defaultColumnWidth = defaultColumnWidth(), foldedSubtasks = foldedSubtasks())

/** [ListStore] in the app's SharedPreferences: one JSON string per list, and the folded keys. */
class PrefsListStore(context: Context) : ListStore {
    private val app = context.applicationContext

    // Opened on first use, which is off the main thread (the view model's background scope).
    private val prefs by lazy { app.getSharedPreferences("list-looks", Context.MODE_PRIVATE) }

    override fun look(listId: String): ListLook {
        val s = prefs.getString(LOOK + listId, null) ?: return ListLook()
        return try {
            ListLook.fromJson(JSONObject(s))
        } catch (_: JSONException) {
            ListLook()
        }
    }

    override fun saveLook(listId: String, look: ListLook) {
        prefs.edit().putString(LOOK + listId, look.toJson(keep = true).toString()).apply()
    }

    override fun defaultView(): ViewConfig? {
        val s = prefs.getString(DEFAULT_VIEW, null) ?: return null
        return try {
            ViewConfig.fromJson(JSONObject(s))
        } catch (_: JSONException) {
            null
        }
    }

    override val defaultViews: SharedFlow<ViewConfig> get() = DEFAULT_VIEWS

    override fun saveDefaultView(view: ViewConfig) {
        prefs.edit().putString(DEFAULT_VIEW, view.toJson().toString()).apply()
        DEFAULT_VIEWS.tryEmit(view)
    }

    override fun folded(): Set<String> = prefs.getStringSet(FOLDED, null)?.toSet().orEmpty()

    override fun saveFolded(keys: Set<String>) {
        prefs.edit().putStringSet(FOLDED, keys.toSet()).apply()
    }

    override val foldTaps: MutableSharedFlow<FoldTap> get() = FOLD_TAPS

    override fun defaultColumnWidth(): Int? = prefs.getInt(DEFAULT_COLUMN_W, 0).takeIf { it > 0 }

    override fun saveDefaultColumnWidth(width: Int) {
        prefs.edit().putInt(DEFAULT_COLUMN_W, width).apply()
        DEFAULT_COLUMN_WIDTHS.tryEmit(width)
    }

    override val defaultColumnWidths: Flow<Int> get() = DEFAULT_COLUMN_WIDTHS

    override fun notebooks(): List<String> = prefs.all.mapNotNull { (k, v) ->
        k.removePrefix(LOOK).takeIf { k.startsWith(LOOK) && v is String && runCatching { JSONObject(v).optBoolean("notebook") }.getOrDefault(false) }
    }

    override fun foldedSubtasks(): List<String> = subtaskFolds(prefs.getString(FOLDED_SUBTASKS, null))

    override fun viewTypes(): Map<String, String> = prefs.all.mapNotNull { (k, v) ->
        if (!k.startsWith(LOOK) || v !is String) return@mapNotNull null
        val type = runCatching { ListLook.fromJson(JSONObject(v)).viewType }.getOrNull() ?: return@mapNotNull null
        k.removePrefix(LOOK) to type
    }.toMap()

    override fun viewTypesMoved(): Boolean = prefs.getBoolean(VIEW_TYPES_MOVED, false)

    override fun noteViewTypesMoved() {
        prefs.edit().putBoolean(VIEW_TYPES_MOVED, true).apply()
    }

    override fun setSubtasksFolded(id: String, folded: Boolean) {
        // (Each list page's store is its own: one lock for the app keeps two taps' changes, and
        // tells them in the order they were saved.)
        synchronized(FOLDED_SUBTASK_CHANGES) {
            val now = foldedSubtasks()
            val next = if (folded) (if (id in now) now else now + id) else now - id
            if (next == now) return
            prefs.edit().putString(FOLDED_SUBTASKS, JSONArray(next).toString()).apply()
            FOLDED_SUBTASK_CHANGES.tryEmit(next)
        }
    }

    override val foldedSubtaskChanges: Flow<List<String>> get() = FOLDED_SUBTASK_CHANGES

    companion object {
        /**
         * At log-out: the folded subtasks are the account's task ids, so they go (the web keeps
         * `ensydo:folded-subtasks`; here they leave with the other places of the account). Blocking.
         */
        fun forgetFoldedSubtasks(context: Context) {
            synchronized(FOLDED_SUBTASK_CHANGES) {
                context.applicationContext.getSharedPreferences("list-looks", Context.MODE_PRIVATE).edit().remove(FOLDED_SUBTASKS).commit()
                FOLDED_SUBTASK_CHANGES.tryEmit(emptyList())
            }
        }

        private const val LOOK = "look:"
        /** The web's `ensydo:folded-subtasks`, as it keeps it: a JSON array of task ids. */
        private const val FOLDED_SUBTASKS = "folded-subtasks"
        private const val VIEW_TYPES_MOVED = "view-types-moved"
        /** The latest only: a list that's slow to hear of them goes straight to the last. */
        private val FOLDED_SUBTASK_CHANGES = MutableSharedFlow<List<String>>(replay = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
        private const val DEFAULT_COLUMN_W = "default-column-w"
        private const val FOLDED = "folded"
        private const val DEFAULT_VIEW = "default-view"

        /** At log-out: a group by tag is folded by the tag's name (`today:tag:#name`). Blocking, off the main thread. */
        fun forgetFolded(context: Context) = PrefsListStore(context).prefs.edit().remove(FOLDED).apply()

        /** One for the app: each list page has a store of its own, and every open list hears it (the newest replayed, for a list whose watch starts after its look was read). */
        private val DEFAULT_VIEWS = MutableSharedFlow<ViewConfig>(replay = 1)
        private val DEFAULT_COLUMN_WIDTHS = MutableSharedFlow<Int>(replay = 1)
        private val FOLD_TAPS = MutableSharedFlow<FoldTap>(extraBufferCapacity = 16)
    }
}

/**
 * A sync note for the view types' carry-over (6zRmgfRH): noted done only when the core says it
 * wrote them ([SyncNote.ViewTypesMoved] without an error). One that failed or was refused (held,
 * the core gone) is sent again after the next sync: the core writes each only where none is.
 */
// @feature:views.layout-sync
fun ListStore.viewTypesMoveEnded(note: SyncNote) {
    if (note is SyncNote.ViewTypesMoved && note.ok) noteViewTypesMoved()
}
