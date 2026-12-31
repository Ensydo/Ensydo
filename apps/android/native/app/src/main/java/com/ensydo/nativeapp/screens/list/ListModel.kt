package com.ensydo.nativeapp.screens.list

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.core.ShareAsk
import com.ensydo.nativeapp.notes.LinkedTask
import com.ensydo.nativeapp.screens.board.COLUMN_WIDTH
import com.ensydo.nativeapp.screens.RowRefs
import com.ensydo.nativeapp.screens.routines.ListRoutine
import com.ensydo.nativeapp.screens.titleLinks
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.listGlyph
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** What a part's heading says; the screen words it. */
@Immutable
sealed interface PartHead {
    data object Pinned : PartHead
    /**
     * A section; [first] and [last] among the list's (the core's: its ⋯ moves it no further);
     * [plus]: it shows no rows, so its heading takes + dragged into the list (the core's).
     * [group]: a shopping list's group (`dairy`), whatever it's called: its icon.
     */
    data class Section(val id: String, val name: String, val first: Boolean = false, val last: Boolean = false, val plus: Boolean = false, val group: String? = null) : PartHead
    data object Completed : PartHead

    /** A group of another grouping: the core's `GroupKey` (`kind` and its fields). */
    data class Group(val kind: String, val date: String?, val days: Long, val priority: Int, val tag: String?, val listName: String?, val listId: String? = null) : PartHead

    /** A list of the area shown (the web's `SublistSections`): its mark, its name; its heading opens it. No drop takes its rows. */
    data class Sublist(val id: String, val name: String, val icon: ListGlyph?, val color: String?) : PartHead
}

/**
 * A row of a part: the task, how deep under its parent it sits. [placeholder]: a row of a long
 * list outside the window read so far (its task is blank); drawn as an empty row of the same
 * height until its window comes. [description]: its description in one line, as the core cut
 * it, while View options show descriptions and it has one.
 */
@Immutable
/** [plus]: + dragged into the list can add right above or below it (the core's `plus`). */
data class PartRow(
    val task: TaskRow,
    val depth: Int,
    val placeholder: Boolean = false,
    val description: String? = null,
    val plus: Boolean = false,
    /** A subtask in another section than its parent: a row of its own there. */
    val apart: Boolean = false,
    /** An open task with subtasks: whether they're folded away (the core's `fold`); null: none to fold. */
    // @feature:tasks.subtask-fold
    val fold: Boolean? = null,
)

/**
 * A part's rows of a long list read by windows: [size] rows, of which those from [lo] are
 * [read]; the others are placeholders. Equal when the same rows were read, without walking
 * the placeholders.
 */
class WindowRows(override val size: Int, private val lo: Int, private val read: List<PartRow>) : AbstractList<PartRow>() {
    override fun get(index: Int): PartRow {
        if (index !in 0 until size) throw IndexOutOfBoundsException("$index of $size")
        val row = if (index >= lo) read.getOrNull(index - lo) else null
        return row ?: PartRow(TaskRow("#$index", "", false, ""), 0, placeholder = true)
    }

    /** Where task [id]'s row is, among the rows read; -1 when it isn't. */
    fun indexOfTask(id: String): Int = read.indexOfFirst { it.task.id == id }.let { if (it < 0) -1 else lo + it }

    // Equal only to another window's rows (comparing with a whole list would walk the placeholders):
    // a model read by windows is never equal to one read whole, which only redraws it once.
    override fun equals(other: Any?): Boolean =
        other is WindowRows && size == other.size && lo == other.lo && read == other.read

    override fun hashCode(): Int = (size * 31 + lo) * 31 + read.hashCode()
}

/** Where task [id]'s row is, -1 when it isn't read: a long list's placeholders aren't walked (each is made as it's asked for). */
internal fun List<PartRow>.indexOfTask(id: String): Int =
    if (this is WindowRows) indexOfTask(id) else indexOfFirst { !it.placeholder && it.task.id == id }

/** Completed's counts of each kind in a windowed [part] (`screens/window.rs`); null: none of its tasks won't be done. */
internal fun doneSplit(part: JSONObject): DoneSplit? =
    part.optJSONObject("completed")?.let { DoneSplit(it.getInt("done"), it.getInt("wontdo"), DoneKind.of(it.optString("kind"))) }

/**
 * A run of rows under one heading, in the order the core gave. [head] null: no heading (the tasks
 * without a section, or grouping none). [open] is how many of its tasks are open. [at]: a long
 * list's, where its first row is among the core's items (`screens/window.rs`); -1 when the whole
 * model was read. [folded]: its rows are left out, folded away on this device (a view's groups:
 * [com.ensydo.nativeapp.screens.list.folded]; a list's page keeps the rows and leaves them out itself).
 * [completed]: a Completed section's counts of each kind, when some of its tasks won't be done.
 */
@Immutable
data class ListPart(val key: String, val head: PartHead?, val rows: List<PartRow>, val open: Int, val at: Int = -1, val folded: Boolean = false, val completed: DoneSplit? = null)

/**
 * View options as they apply (the core's `ListOptions`). [lines]: a title's lines, 0 for all;
 * [notes]: rows show their description; [view]: all of it as a config (what a choice changes,
 * and what Use for new lists keeps); [reset]: what Reset sets the look's view to, null to clear
 * it; [changed]: what differs from this device's defaults, in View options' order (`sort`,
 * `group`, `titleLines`, `description`, `boardDone`, `cards`, `columnWidth`), empty when nothing does.
 */
@Immutable
data class ListOptions(
    val group: String,
    val sort: String,
    val dir: String,
    val doneMode: DoneMode,
    val groupings: List<String>,
    val sortings: List<String>,
    val lines: Int = 2,
    /** The title lines offered, in order (0: all of it). */
    val lineChoices: List<Int> = emptyList(),
    /** The sort has a direction to choose: the order button shows. */
    val dirApplies: Boolean = false,
    val notes: Boolean = false,
    val view: ViewConfig = ViewConfig(group, sort, dir),
    val reset: ViewConfig? = null,
    val changed: List<String> = emptyList(),
    /** A board's columns' width as it applies (dp): the list's own, else this device's (the core's). */
    val columnWidth: Int = COLUMN_WIDTH,
)

/**
 * An area a list's Move to area offers ([here]: the one it shows in now, checked; [ask]: what
 * moving there asks first, as the move changes who sees the list).
 */
@Immutable
data class MoveTarget(val id: String, val name: String, val here: Boolean = false, val ask: ShareAsk? = null)

/**
 * A list's screen as the core publishes it (crates/ensydo-core/src/screens/list.rs `ListScreen`):
 * the parts the page draws, as the core cut them (Pinned, the tasks without a section, each
 * section, empty ones too, or the groups of another grouping, then the Completed section).
 * Nothing is cut, sorted or filtered here.
 */
@Immutable
data class ListModel(
    val id: String,
    val name: String,
    val options: ListOptions,
    val parts: List<ListPart>,
    /** Completed tasks and completed subtasks: what the Completed chip counts. */
    val doneCount: Int,
    /** A long list read by windows: how many items the core has (headings and rows); -1 when read whole. */
    val count: Int = -1,
    /** It's the Inbox (no Edit, Archive or Delete). */
    val inbox: Boolean = false,
    /** Its colour as stored (null: none): its sections' names take it (the web's `colorHeading`). */
    val color: String? = null,
    /** It can get a new section (the core's `canAddSection`): a board column's ⋯ Add section left and right and its + Add section. */
    val canAddSection: Boolean = false,
    /** It's archived (its menu offers to take it out). */
    val archived: Boolean = false,
    /** It's in the trash: its page leaves. */
    val trashed: Boolean = false,
    /** The filter chips (Types, Assigned to, Tags). */
    val filters: ListFilters = ListFilters(),
    /** The list's description (Markdown), empty when it has none. */
    val description: String = "",
    /** The tasks this device has that links in the page point to, by code: the description's chips. */
    val linked: Map<String, LinkedTask> = emptyMap(),
    /** Laid out as a board (the core's `layout`): its tasks are the board screen's ([com.ensydo.nativeapp.screens.board.BoardModel]). */
    val board: Boolean = false,
    /** Its routines, above its tasks (the core's `routines`): none while the filter's Types hides them. */
    val routines: List<ListRoutine> = emptyList(),
    /** The day it was built for (`YYYY-MM-DD`): the day a routine's check checks in. */
    val today: String = "",
    /** When that day ends (ms): the core wants a `tick` then. */
    val nextDayAt: Long? = null,
    /** What its Move to area offers, as the core picked them (`moveTargets`); empty: no Move to area. */
    val moveTargets: List<MoveTarget> = emptyList(),
    /** It's an area (the core's `area`): its lists' parts follow its own tasks; no list ⋮, no new routine in it. */
    val area: Boolean = false,
    /** Its icon as the core gives it (an area's page shows it in its header). */
    val icon: ListGlyph? = null,
    /** Shared with others: how much of what they do here is told (the core's `notify`: `default`, `all`, `mine`, `off`); null: not shared, no Notifications. */
    val notify: String? = null,
    /** Someone else's, shared with the user (the core's `member`): no Archive or Delete. */
    val member: Boolean = false,
    /** A tour's first list (the core's `tour`): its banner ends the tour. */
    val tour: Boolean = false,
    /** It has a live read-only link (the core's `link`, the last pull's word): the mark by its title. */
    // @feature:share.view-link
    val link: Boolean = false,
    /** A notebook (the core's `notebook`: the view type picked on any of the user's devices, else this device's look): + makes a note at once, its notes show their first lines. */
    // @feature:notes.notebook
    val notebook: Boolean = false,
    /** A shopping list (the core's `shopping`): what's added goes under its group of the shop. */
    // @feature:lists.shopping
    val shopping: Boolean = false,
    /** What its people often buy and isn't on it now, the most often bought first (the core's `often`). */
    val often: List<String> = emptyList(),
) {
    /** What the filter bar shows. */
    val chips: ChipBar get() = ChipBar(filters, doneCount, if (board && options.doneMode == DoneMode.Section) DoneMode.Inline else options.doneMode, board = board, doneColumn = board)

    /** Read by windows ([count] and each part's `at` are the core's item indices). */
    val windowed: Boolean get() = count >= 0

    companion object {
        fun parse(json: JSONObject): ListModel {
            val id = json.getString("id")
            val options = optionsOf(json.getJSONObject("options"))
            val linked = RowRefs.of(json)
            if (json.has("items")) return windowed(json, id, options, linked)
            val ps = json.optJSONArray("parts") ?: JSONArray()
            val parts = (0 until ps.length()).map { i ->
                val p = ps.getJSONObject(i)
                ListPart(p.getString("key"), head(p.optJSONObject("head")), partRows(p.getJSONArray("rows"), linked), p.getInt("open"))
            }
            val done = json.optJSONArray("done")?.length() ?: 0
            return ListModel(
                id, json.getString("name"), options, parts, done + json.optInt("doneSubtasks"),
                inbox = json.optBoolean("inbox"), color = json.optString("color").takeIf { !json.isNull("color") && it.isNotEmpty() }, canAddSection = json.optBoolean("canAddSection"), archived = json.optBoolean("archived"), trashed = json.optBoolean("trashed"),
                filters = ListFilters.parse(json.optJSONObject("filters")),
                description = json.optString("description"),
                linked = linked.tasks,
                moveTargets = moveTargetsOf(json),
                notify = if (json.isNull("notify")) null else json.optString("notify").ifEmpty { null },
                member = json.optBoolean("member"),
                tour = json.optBoolean("tour"),
                link = json.optBoolean("link"),
                notebook = json.optBoolean("notebook"),
                shopping = json.optBoolean("shopping"),
                often = strings(json.optJSONArray("often")),
                board = json.optString("layout") == "board",
                routines = ListRoutine.parseAll(json.optJSONArray("routines")),
                today = json.optString("today"),
                nextDayAt = if (json.isNull("nextDayAt")) null else json.getLong("nextDayAt"),
                area = json.optBoolean("area"),
                icon = json.optJSONObject("icon")?.let(::listGlyph),
            )
        }

        /** The core's `moveTargets`. */
        private fun moveTargetsOf(json: JSONObject): List<MoveTarget> {
            val a = json.optJSONArray("moveTargets") ?: return emptyList()
            return (0 until a.length()).map { a.getJSONObject(it) }.map { MoveTarget(it.getString("id"), it.optString("name"), it.optBoolean("here"), ShareAsk.of(it.optJSONObject("ask"))) }
        }

        /** The core's `ListOptions` (also a board's). */
        internal fun optionsOf(o: JSONObject): ListOptions {
            val group = o.getString("group")
            val sort = o.getString("sort")
            val dir = o.getString("dir")
            return ListOptions(
                group = group,
                sort = sort,
                dir = dir,
                doneMode = DoneMode.of(o.optString("doneMode")),
                groupings = strings(o.optJSONArray("groupings")),
                sortings = strings(o.optJSONArray("sortings")),
                lines = o.optInt("lines", 2),
                lineChoices = o.optJSONArray("lineChoices").let { a -> if (a == null) emptyList() else (0 until a.length()).map { a.getInt(it) } },
                dirApplies = o.optBoolean("dirApplies"),
                notes = o.optBoolean("notes"),
                view = ViewConfig.fromJson(o.optJSONObject("view")) ?: ViewConfig(group, sort, dir),
                reset = ViewConfig.fromJson(o.optJSONObject("reset")),
                changed = strings(o.optJSONArray("changed")),
                columnWidth = o.optInt("columnWidth", COLUMN_WIDTH),
            )
        }

        /**
         * A long list's head and window (`screens/window.rs`): the parts as the core summed them up,
         * each with the window's rows read and placeholders for the others. Costs the window and
         * the parts, whatever the list's length.
         */
        private fun windowed(json: JSONObject, id: String, options: ListOptions, linked: RowRefs): ListModel {
            val from = json.getInt("from")
            val items = json.getJSONArray("items")
            val parts = json.getJSONArray("parts")
            val out = (0 until parts.length()).map { i ->
                val p = parts.getJSONObject(i)
                val at = p.getInt("at")
                val size = p.getInt("rows")
                // The window's rows of this part: items from..from+n against at..at+size.
                val lo = maxOf(at, from)
                val hi = minOf(at + size, from + items.length())
                val read = (lo until hi).map { partRow(items.getJSONObject(it - from).getJSONObject("row"), linked) }
                val head = p.optJSONObject("head")?.optJSONObject("head")
                ListPart(p.getString("key"), head(head), WindowRows(size, (lo - at).coerceAtLeast(0), read), p.getInt("open"), at, completed = doneSplit(p))
            }
            return ListModel(
                id, json.getString("name"), options, out,
                json.optInt("doneCount") + json.optInt("doneSubtasks"), json.getInt("count"),
                inbox = json.optBoolean("inbox"), color = json.optString("color").takeIf { !json.isNull("color") && it.isNotEmpty() }, canAddSection = json.optBoolean("canAddSection"), archived = json.optBoolean("archived"), trashed = json.optBoolean("trashed"),
                filters = ListFilters.parse(json.optJSONObject("filters")),
                description = json.optString("description"),
                linked = linked.tasks,
                moveTargets = moveTargetsOf(json),
                notify = if (json.isNull("notify")) null else json.optString("notify").ifEmpty { null },
                member = json.optBoolean("member"),
                tour = json.optBoolean("tour"),
                link = json.optBoolean("link"),
                notebook = json.optBoolean("notebook"),
                shopping = json.optBoolean("shopping"),
                often = strings(json.optJSONArray("often")),
                board = json.optString("layout") == "board",
                routines = ListRoutine.parseAll(json.optJSONArray("routines")),
                today = json.optString("today"),
                nextDayAt = if (json.isNull("nextDayAt")) null else json.getLong("nextDayAt"),
                area = json.optBoolean("area"),
                icon = json.optJSONObject("icon")?.let(::listGlyph),
            )
        }

        /** A part's heading (the core's `PartHead`); null: none. */
        private fun head(h: JSONObject?): PartHead? = when (h?.getString("kind")) {
            "pinned" -> PartHead.Pinned
            "section" -> PartHead.Section(h.getString("id"), h.optString("name"), h.optBoolean("first"), h.optBoolean("last"), h.optBoolean("plus"), h.optString("group").ifEmpty { null })
            "completed" -> PartHead.Completed
            "group" -> groupHead(h.getJSONObject("key"))
            "sublist" -> PartHead.Sublist(
                h.getString("id"), h.optString("name"), h.optJSONObject("icon")?.let(::listGlyph),
                h.optString("color").takeIf { !h.isNull("color") && it.isNotEmpty() },
            )
            else -> null
        }

        internal fun groupHead(key: JSONObject): PartHead? = when (key.getString("kind")) {
            "pinned" -> PartHead.Pinned
            "all" -> null
            else -> PartHead.Group(
                kind = key.getString("kind"),
                date = key.optString("date").ifEmpty { null },
                days = key.optLong("days"),
                priority = key.optInt("priority"),
                tag = key.optString("tag").ifEmpty { null },
                listName = null,
                listId = key.optString("id").ifEmpty { null },
            )
        }

        internal fun partRow(r: JSONObject, linked: RowRefs) = PartRow(
            taskOf(r.getJSONObject("task"), linked),
            r.optInt("depth"),
            description = r.optString("description").ifEmpty { null },
            plus = r.optBoolean("plus"),
            apart = !r.isNull("apart"),
            fold = if (r.has("fold")) r.optBoolean("fold") else null,
        )

        internal fun partRows(a: JSONArray, linked: RowRefs): List<PartRow> =
            (0 until a.length()).map { partRow(a.getJSONObject(it), linked) }

        private fun taskOf(t: JSONObject, linked: RowRefs) = TaskRow.parse(t, linked)

        private fun strings(a: JSONArray?): List<String> = if (a == null) emptyList() else (0 until a.length()).map { a.getString(it) }
    }
}

/** A task's card (the core's `{"screen":"task"}`) read for its parent's id: none for a task that isn't a subtask, or a card that can't be read. */
// @feature:tasks.subtask-fold
internal fun cardParent(card: String): String? = try {
    JSONObject(card).optString("parent").takeIf { it.isNotEmpty() }
} catch (_: JSONException) {
    null
}
