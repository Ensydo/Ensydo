package com.ensydo.nativeapp.screens.list

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.screens.routines.Pictures
import com.ensydo.nativeapp.screens.routines.PersonAvatar
import org.json.JSONArray
import org.json.JSONObject

/** A filter chip's choice of one option (the core's `FilterPick`): its tasks only, or all but theirs. */
enum class FilterPick(val wire: String) {
    In("in"),
    Out("out");

    companion object {
        fun of(wire: String?): FilterPick? = entries.firstOrNull { it.wire == wire }

        /** A tap on an option (`cyclePick`): off, in, out, off. */
        fun cycle(p: FilterPick?): FilterPick? = when (p) {
            null -> In
            In -> Out
            Out -> null
        }
    }
}

/**
 * What the filter chips have chosen (the core's `ListFilter`, the web's `TaskFilter`): for the
 * session only, sent in the list's key but never kept on the device. The core picks the tasks.
 */
@Immutable
data class ListFilter(
    val tags: Map<String, FilterPick> = emptyMap(),
    val assignees: Map<String, FilterPick> = emptyMap(),
    val hiddenKinds: Set<String> = emptySet(),
    /** What's typed in the page filter (F), as typed: the core matches it (`ListFilter.query`). */
    // @feature:views.page-filter
    val query: String = "",
    /**
     * Tasks added while filtering (the core's `ListFilter.added`, the web's `TaskFilter.added`):
     * the core shows them though they don't match. Any change to the filter empties it.
     */
    // @feature:views.page-filter
    val added: Set<String> = emptySet(),
) {
    val isEmpty: Boolean get() = tags.isEmpty() && assignees.isEmpty() && hiddenKinds.isEmpty() && query.isBlank()

    /** The chips' choices gone, what's typed kept (Reset, the web's `clearTags`); null when that leaves nothing. */
    fun withoutChips(): ListFilter? = ListFilter(query = query).takeIf { !it.isEmpty }

    fun withTag(tag: String, pick: FilterPick?): ListFilter = copy(tags = put(tags, tag, pick), added = emptySet())

    fun withAssignee(id: String, pick: FilterPick?): ListFilter = copy(assignees = put(assignees, id, pick), added = emptySet())

    /** The eye: hides [kind], or shows it again (`toggleKind`). */
    fun toggleKind(kind: String): ListFilter =
        copy(hiddenKinds = if (kind in hiddenKinds) hiddenKinds - kind else hiddenKinds + kind, added = emptySet())

    /** Focus: only [kind] of the chip's [kinds]; again, all of them (`focusKind`). */
    fun focusKind(kind: String, kinds: List<String>): ListFilter =
        copy(hiddenKinds = if (isOnlyKind(kind, kinds)) emptySet() else kinds.filter { it != kind }.toSet(), added = emptySet())

    /** What's typed in the page filter now: a new query empties what was added under the last one. */
    // @feature:views.page-filter
    fun withQuery(next: String): ListFilter = if (next == query) this else copy(query = next, added = emptySet())

    fun isOnlyKind(kind: String, kinds: List<String>): Boolean = kind !in hiddenKinds && kinds.all { it == kind || it in hiddenKinds }

    fun toJson(): JSONObject = JSONObject().also { o ->
        if (tags.isNotEmpty()) o.put("tags", picks(tags))
        if (assignees.isNotEmpty()) o.put("assignees", picks(assignees))
        if (hiddenKinds.isNotEmpty()) o.put("hiddenKinds", JSONArray(hiddenKinds.toSortedSet()))
        if (query.isNotEmpty()) o.put("query", query)
        if (added.isNotEmpty()) o.put("added", JSONArray(added.toSortedSet()))
    }

    private companion object {
        fun put(m: Map<String, FilterPick>, k: String, p: FilterPick?) = if (p == null) m - k else m + (k to p)

        fun picks(m: Map<String, FilterPick>) = JSONObject().also { o -> m.toSortedMap().forEach { (k, v) -> o.put(k, v.wire) } }
    }
}

/** A tag the Tags chip offers (the core's `TagOption`). */
@Immutable
data class TagOption(val tag: String, val color: String, val count: Int, val pick: FilterPick?)

/** A person the Assigned to chip offers, or nobody (the core's `PersonOption`). */
@Immutable
data class PersonOption(
    val id: String,
    val me: Boolean,
    val nobody: Boolean,
    val name: String,
    val avatar: PersonAvatar?,
    val pick: FilterPick?,
)

/** A kind the Types chip offers (the core's `KindOption`). */
@Immutable
data class KindOption(val kind: String, val count: Int, val hidden: Boolean)

/** A chosen Tags or Assigned to chip: its first chosen option's index and how many more. */
@Immutable
data class ChipPick(val first: Int, val more: Int)

/** A chosen Types chip: one kind left, nothing, or the kinds hidden. */
@Immutable
sealed interface KindsChip {
    data class Only(val shown: String) : KindsChip
    data object Nothing : KindsChip
    data class Not(val hidden: List<String>) : KindsChip
}

/** The filter chips (the core's `ListFilters`): what each offers and says; an empty option list hides its chip. */
@Immutable
data class ListFilters(
    val kinds: List<KindOption> = emptyList(),
    val kindsChip: KindsChip? = null,
    val assignees: List<PersonOption> = emptyList(),
    val assigneesChip: ChipPick? = null,
    val tags: List<TagOption> = emptyList(),
    val tagsChip: ChipPick? = null,
    val active: Boolean = false,
) {
    companion object {
        fun parse(o: JSONObject?): ListFilters {
            o ?: return ListFilters()
            return ListFilters(
                kinds = objects(o.optJSONArray("kinds")).map { KindOption(it.getString("kind"), it.optInt("count"), it.optBoolean("hidden")) },
                kindsChip = o.optJSONObject("kindsChip")?.let { k ->
                    when (k.optString("kind")) {
                        "only" -> KindsChip.Only(k.getString("shown"))
                        "nothing" -> KindsChip.Nothing
                        "not" -> KindsChip.Not(k.getJSONArray("hidden").let { a -> (0 until a.length()).map(a::getString) })
                        else -> null
                    }
                },
                assignees = objects(o.optJSONArray("assignees")).map { p ->
                    PersonOption(
                        id = p.getString("id"),
                        me = p.optBoolean("me"),
                        nobody = p.optBoolean("nobody"),
                        name = p.optString("name"),
                        avatar = p.optJSONObject("avatar")?.let { a ->
                            PersonAvatar(Pictures.decode(if (a.isNull("picture")) null else a.getString("picture")), a.getString("color"), a.optString("letters"))
                        },
                        pick = FilterPick.of(p.optString("pick")),
                    )
                },
                assigneesChip = chip(o.optJSONObject("assigneesChip")),
                tags = objects(o.optJSONArray("tags")).map {
                    TagOption(it.getString("tag"), it.optString("color"), it.optInt("count"), FilterPick.of(it.optString("pick")))
                },
                tagsChip = chip(o.optJSONObject("tagsChip")),
                active = o.optBoolean("active"),
            )
        }

        private fun chip(o: JSONObject?) = o?.let { ChipPick(it.getInt("first"), it.optInt("more")) }

        private fun objects(a: JSONArray?): List<JSONObject> = if (a == null) emptyList() else (0 until a.length()).map(a::getJSONObject)
    }
}

/**
 * What a page's filter bar shows (`TagFilterBar.svelte`): the core's [filters], and the Completed
 * chip with [doneCount] tasks in [mode] ([offersDone]: false where the page has none). A [board]
 * has them or not, never in a section; a list's has a column for them ([doneColumn]).
 */
@Immutable
data class ChipBar(val filters: ListFilters, val doneCount: Int, val mode: DoneMode, val offersDone: Boolean = true, val board: Boolean = false, val doneColumn: Boolean = false) {
    /** The Completed chip shows: offered, and there are completed tasks or it's on. */
    val doneChip: Boolean get() = offersDone && (doneCount > 0 || mode != DoneMode.Off)

    /** What a tap on the Completed chip changes it to. */
    val nextMode: DoneMode get() = if (board && mode != DoneMode.Off) DoneMode.Off else mode.next()

    /** Something is chosen for Reset to take back (the web's `filtered`): Completed counts only where the page offers it. */
    val filtered: Boolean get() = (offersDone && mode != DoneMode.Off) || filters.active

    /** There's a chip to show at all. */
    val any: Boolean get() = doneChip || filters.kinds.isNotEmpty() || filters.assignees.isNotEmpty() || filters.tags.isNotEmpty()
}

/** What the filter bar's taps do, and the session's choice they change ([filter]). [onTags]: the Tags sheet is open or not (the model has every tag only while it is). */
@Immutable
class ChipTaps(
    val filter: ListFilter = ListFilter(),
    val onCycleDone: () -> Unit = {},
    val onReset: () -> Unit = {},
    val onFilter: ((ListFilter) -> ListFilter) -> Unit = {},
    val onTags: (Boolean) -> Unit = {},
)
