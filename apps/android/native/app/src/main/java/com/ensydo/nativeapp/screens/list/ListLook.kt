package com.ensydo.nativeapp.screens.list

import androidx.compose.runtime.Immutable
import org.json.JSONArray
import org.json.JSONObject

/**
 * A list's View options as the core's `ViewConfig` writes them (crates/ensydo-core/src/screens/arrange.rs):
 * the wire names (`section`, `due`, `asc`, ...), kept as the core spells them. [lines] (a title's
 * lines, 0 for all), [notes] (the description under the title) and [cards] (a board's) are left
 * out of the JSON while unset, so the core's fallbacks apply. [done] (a board's Completed column)
 * is kept as the core wrote it and written back untouched: the phone has no board yet, but a
 * choice made here mustn't drop one made on the web. [overdue] is Today's Overdue place (`top`,
 * `bottom`; unset: under the routines), left out while unset. [picked]: which of [group], [sort]
 * and [dir] were picked on this device (the core's `Picked` bits), so the others follow the view's
 * default; the core says it, a change of one adds its bit ([pick]).
 */
@Immutable
data class ViewConfig(
    val group: String,
    val sort: String,
    val dir: String,
    val lines: Int? = null,
    val notes: Boolean? = null,
    val cards: Boolean? = null,
    /** What a board's tasks show below their title ([CARD_PARTS]); null: all of it. */
    val card: List<String>? = null,
    val done: String? = null,
    val overdue: String? = null,
    val picked: Int? = null,
) {
    fun toJson(): JSONObject = JSONObject().put("group", group).put("sort", sort).put("dir", dir).also { o ->
        lines?.let { o.put("lines", it) }
        notes?.let { o.put("notes", it) }
        cards?.let { o.put("cards", it) }
        card?.let { o.put("card", JSONArray(it)) }
        done?.let { o.put("done", it) }
        overdue?.let { o.put("overdue", it) }
        picked?.let { o.put("picked", it) }
    }

    /** With [bit] ([GROUP], [SORT], [DIR]) said to be picked. */
    fun pick(bit: Int): ViewConfig = copy(picked = (picked ?: 0) or bit)

    /** Whether a board's tasks show [part] of their details. */
    fun shows(part: String): Boolean = card == null || part in card

    /** With [part] of a board's tasks' details shown or not. */
    fun toggled(part: String): ViewConfig = copy(card = CARD_PARTS.filter { if (it == part) !shows(it) else shows(it) })

    companion object {
        /** The details a board's tasks show, each on or off (the core's `CardParts`). */
        val CARD_PARTS = listOf("date", "tags", "people", "counts")

        /** [picked]'s bits. */
        const val GROUP = 1
        const val SORT = 2
        const val DIR = 4

        private val GROUPS = setOf("none", "section", "due", "priority", "tag", "list", "changed")
        private val SORTS = setOf("manual", "due", "priority", "title", "changed")
        private val DIRS = setOf("asc", "desc")
        private val OVERDUE = setOf("top", "bottom")

        /**
         * Null for a missing config or one with a group, sort or direction the core doesn't know
         * (it would never publish the screen); an optional part of another shape reads as unset,
         * as the core reads it.
         */
        fun fromJson(o: JSONObject?): ViewConfig? {
            o ?: return null
            val group = o.optString("group").ifEmpty { return null }
            val sort = o.optString("sort").ifEmpty { return null }
            val dir = o.optString("dir").ifEmpty { return null }
            if (group !in GROUPS || sort !in SORTS || dir !in DIRS) return null
            return ViewConfig(
                group,
                sort,
                dir,
                lines = (o.opt("lines") as? Int)?.takeIf { it in 0..255 },
                notes = o.opt("notes") as? Boolean,
                cards = o.opt("cards") as? Boolean,
                card = (o.opt("card") as? JSONArray)?.let { a -> CARD_PARTS.filter { p -> (0 until a.length()).any { a.opt(it) == p } } },
                done = o.opt("done") as? String,
                overdue = (o.opt("overdue") as? String)?.takeIf { it in OVERDUE },
                picked = (o.opt("picked") as? Int)?.takeIf { it in 0..7 },
            )
        }
    }
}

/** How a list shows its completed tasks; the Completed chip goes round off, inline, section. */
enum class DoneMode(val wire: String) {
    Off("off"),
    Inline("inline"),
    Section("section");

    /** The chip's next stop. */
    fun next(): DoneMode = when (this) {
        Off -> Inline
        Inline -> Section
        Section -> Off
    }

    companion object {
        fun of(wire: String?): DoneMode = entries.firstOrNull { it.wire == wire } ?: Off
    }
}

/**
 * How this device shows one list (the core's `ListLook`, the web's `ensydo:list-looks`): the
 * device keeps it per list and sends it in the list's screen key. Only what the phone can
 * set is here; unset parts fall back as the core says. [defaultView] is this device's View
 * options for lists (Use for new lists, the web's `ensydo:list-defaults`): kept once for every
 * list ([ListStore.defaultView]), not with each list's look, and put in each list's key; so is
 * [defaultColumnWidth], this device's board column width ([ListStore.defaultColumnWidth]).
 */
@Immutable
data class ListLook(
    val view: ViewConfig? = null,
    val showDone: Boolean? = null,
    val doneSection: Boolean? = null,
    /** The filter chips' choice: for the session, never kept ([toJson] with `keep`). */
    val filter: ListFilter? = null,
    val defaultView: ViewConfig? = null,
    /** View options' List or Board (the core's `layout`, `list` or `board`); unset: the list's own. */
    val layout: String? = null,
    /** A board's column width chosen for this list (dp, View options' Column width); unset: the device's. */
    val columnWidth: Int? = null,
    val defaultColumnWidth: Int? = null,
    /** View options' Notebook (the web's `ListLook.notebook`, 1Gbh2nbZ): a notebook on this device; unset: not one. */
    // @feature:notes.notebook
    val notebook: Boolean? = null,
    /** The tasks whose subtasks are folded on this device, for every list ([ListStore.foldedSubtasks]); in each list's key, never kept with its look. */
    // @feature:tasks.subtask-fold
    val foldedSubtasks: List<String> = emptyList(),
) {
    /** How completed tasks show under this look (off when unset). */
    val doneMode: DoneMode
        get() = when {
            showDone != true -> DoneMode.Off
            doneSection == true -> DoneMode.Section
            else -> DoneMode.Inline
        }

    val isEmpty: Boolean get() =
        view == null && showDone == null && doneSection == null && defaultView == null && layout == null &&
            columnWidth == null && defaultColumnWidth == null && notebook == null && (filter == null || filter.isEmpty) && foldedSubtasks.isEmpty()

    /** The Completed chip's setting: written as the web does. Off leaves `doneSection` as it is. */
    fun withDoneMode(mode: DoneMode): ListLook = when (mode) {
        DoneMode.Off -> copy(showDone = false)
        DoneMode.Inline -> copy(showDone = true, doneSection = false)
        DoneMode.Section -> copy(showDone = true, doneSection = true)
    }

    /** The view type chosen for the list on this device (List, Board or Notebook), null: none chosen. */
    // @feature:views.layout-sync
    val viewType: String?
        get() = if (notebook == true) "notebook" else layout

    /**
     * This look with the view type the core shows the list with ([board], [notebook]: the user's,
     * picked on any of their devices, 6zRmgfRH), so View options chosen on top of it aren't hidden by
     * it. Unchanged where it's this look's own already.
     */
    // @feature:views.layout-sync
    fun shownAs(board: Boolean, notebook: Boolean): ListLook = when {
        notebook -> if (this.notebook == true) this else withPreset("notebook")
        this.notebook == true -> withPreset(if (board) "board" else "list")
        board -> if (layout == "board") this else withPreset("board")
        layout == "board" -> withPreset("list")
        else -> this
    }

    /** Resets the filters (the Reset pill): the chips' choices gone, completed tasks hidden again (what's typed stays). */
    fun reset(): ListLook = copy(showDone = false, filter = filter?.withoutChips())

    /** What's typed in the page filter, in the look's filter ([ListFilter.withQuery]); never kept on the device. */
    // @feature:views.page-filter
    fun withQuery(query: String): ListLook = copy(filter = (filter ?: ListFilter()).withQuery(query).takeIf { !it.isEmpty })

    /**
     * Task [id] was added: while the filter's on, it's shown though it may not match
     * ([ListFilter.added]); with no filter, nothing changes.
     */
    // @feature:views.page-filter
    fun withAdded(id: String): ListLook {
        val f = filter?.takeIf { !it.isEmpty && id !in it.added } ?: return this
        return copy(filter = f.copy(added = f.added + id))
    }

    /** The look as the core's key takes it; [keep]: as the device keeps it, without the filter. */
    fun toJson(keep: Boolean = false): JSONObject = JSONObject().also { o ->
        view?.let { o.put("view", it.toJson()) }
        defaultView?.let { o.put("defaultView", it.toJson()) }
        showDone?.let { o.put("showDone", it) }
        doneSection?.let { o.put("doneSection", it) }
        layout?.let { o.put("layout", it) }
        columnWidth?.let { o.put("columnWidth", it) }
        defaultColumnWidth?.let { o.put("defaultColumnWidth", it) }
        notebook?.let { o.put("notebook", it) }
        if (!keep) filter?.takeIf { !it.isEmpty }?.let { o.put("filter", it.toJson()) }
        if (!keep && foldedSubtasks.isNotEmpty()) o.put("foldedSubtasks", JSONArray(foldedSubtasks))
    }

    companion object {
        fun fromJson(o: JSONObject): ListLook = ListLook(
            view = ViewConfig.fromJson(o.optJSONObject("view")),
            defaultView = ViewConfig.fromJson(o.optJSONObject("defaultView")),
            showDone = if (o.has("showDone")) o.optBoolean("showDone") else null,
            doneSection = if (o.has("doneSection")) o.optBoolean("doneSection") else null,
            layout = o.optString("layout").takeIf { it == "list" || it == "board" },
            columnWidth = o.optInt("columnWidth", 0).takeIf { it > 0 },
            defaultColumnWidth = o.optInt("defaultColumnWidth", 0).takeIf { it > 0 },
            notebook = if (o.has("notebook")) o.optBoolean("notebook") else null,
        )
    }
}

/** The core's screen key for list [id] shown as [look] (omitted when empty: screens/mod.rs `ScreenKey::List`). */
fun listKey(id: String, look: ListLook): String = key("list", id, look)

/** The core's screen key for list [id]'s board shown as [look] (`ScreenKey::Board`). */
fun boardKey(id: String, look: ListLook): String = key("board", id, look)

/** The core's screen key for area [id]'s page shown as [look] (`ScreenKey::Area`). */
fun areaKey(id: String, look: ListLook): String = key("area", id, look)

/** The core's screen key for area [id]'s board shown as [look] (`ScreenKey::AreaBoard`). */
fun areaBoardKey(id: String, look: ListLook): String = key("areaBoard", id, look)

private fun key(screen: String, id: String, look: ListLook): String {
    val o = JSONObject().put("screen", screen).put("id", id)
    if (!look.isEmpty) o.put("look", look.toJson())
    return o.toString()
}

/** A notebook's View options (`notebooks.ts` `NOTEBOOK_VIEW`): no grouping, the last changed first. */
// @feature:notes.notebook
val NOTEBOOK_VIEW = ViewConfig("none", "changed", "asc")

/**
 * The look a layout's choice in View options sets (`notebooks.ts` `presetLook`): a notebook is a
 * list sorted by last change; leaving it gives the list its own View options back.
 */
// @feature:notes.notebook
fun ListLook.withPreset(preset: String): ListLook = when (preset) {
    "notebook" -> copy(layout = "list", notebook = true, view = NOTEBOOK_VIEW)
    // (Not a notebook is unset, so the key stays the one before.)
    else -> copy(layout = preset, notebook = null, view = if (notebook == true) null else view)
}
