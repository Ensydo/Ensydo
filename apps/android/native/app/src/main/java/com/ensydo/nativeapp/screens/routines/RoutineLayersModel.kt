package com.ensydo.nativeapp.screens.routines

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.listGlyph
import org.json.JSONArray
import org.json.JSONObject

/**
 * A change to this device's soloed rows (the core's `SoloChange`): the rows of [clear]'s kind lose
 * their solos (`place`, `cat`, `kind`, `all`), then [remove] go and [add] come, each once.
 */
@Immutable
data class SoloChange(val clear: String?, val add: List<String>, val remove: List<String>) {
    /** The solos after it, from [solo] as they are now. */
    fun apply(solo: List<String>): List<String> {
        val kept = solo.filter { !clears(it) && it !in remove }
        return kept + add.filter { it !in kept }.distinct()
    }

    private fun clears(key: String) = when (clear) {
        "all" -> true
        "kind" -> key.startsWith("kind:")
        "cat" -> key.startsWith("cat:")
        "place" -> !key.startsWith("kind:") && !key.startsWith("cat:")
        else -> false
    }
}

/** A change to this device's kinds switched off (the core's `KindsChange`): [set] them all, else [remove] then [add]. */
@Immutable
data class KindsChange(val set: List<String>?, val add: List<String>, val remove: List<String>) {
    /** The kinds off after it, from [hidden] as they are now. */
    fun apply(hidden: List<String>): List<String> {
        val kept = set ?: hidden.filter { it !in remove }
        return kept + add.filter { it !in kept }.distinct()
    }
}

/**
 * What a tap on a switch changes, as the core worked it out
 * (crates/ensydo-core/src/screens/routine_layers.rs `LayerAct`): the keys the settings record's
 * `habitsHidden` shows again and hides (sent back to the core), and what changes in this device's
 * solos and kinds switched off (null: nothing), applied to the page's look as it is at the tap, so
 * quick taps on the same model add up.
 */
@Immutable
data class LayerAct(
    val show: List<String>,
    val hide: List<String>,
    val solo: SoloChange?,
    val kindsHidden: KindsChange?,
) {
    /** The synced part is there to write. */
    val writes: Boolean get() = show.isNotEmpty() || hide.isNotEmpty()

    companion object {
        val NONE = LayerAct(emptyList(), emptyList(), null, null)
    }
}

/** A row's mark (the core's `LayerMark`): what the row draws, and the words of a row without a name. */
sealed interface RoutineLayerMark {
    /** A kind of routine: `build`, `avoid` or `chore`. */
    data class Kind(val kind: String) : RoutineLayerMark

    data object Category : RoutineLayerMark

    data object NoCategory : RoutineLayerMark

    data object SharedWithMe : RoutineLayerMark

    data object Mine : RoutineLayerMark

    /**
     * An area's heading ([shared]: "Shared with you"): its [glyph] and [color] as Tasks heads it
     * (on an area's square; [legacy], a list heading a group: as a list's); no glyph for "Shared
     * with you" and "Personal".
     */
    data class Area(val shared: Boolean, val glyph: ListGlyph? = null, val color: String? = null, val legacy: Boolean = false) : RoutineLayerMark

    /** A list: its icon and colour as in Browse. */
    data class List(val glyph: ListGlyph, val color: String?) : RoutineLayerMark

    data object People : RoutineLayerMark
}

/** One switch (the core's `LayerRow`): [name] null when the shell words it from its [mark]. */
@Immutable
data class RoutineLayerRow(
    val key: String,
    val name: String?,
    val mark: RoutineLayerMark,
    val shown: Boolean,
    val soloed: Boolean,
    val heading: Boolean,
    val nested: Boolean,
    /** A tap while it's off. */
    val show: LayerAct,
    /** A tap while it shows. */
    val hide: LayerAct,
    /** "Show only this"; null for an area's heading. */
    val only: LayerAct?,
    /** Its solo button while it isn't soloed. */
    val solo: LayerAct,
    /** Its solo button while it's soloed. */
    val unsolo: LayerAct,
    /** The area heading's key it's under: folded away with it. */
    val under: String? = null,
) {
    /** What a tap on it changes now. */
    val toggle: LayerAct get() = if (shown) hide else show

    /** What its solo button changes now. */
    val soloTap: LayerAct get() = if (soloed) unsolo else solo
}

/** A row as a tap set it ([shown], [soloed]; null: as the model has it), drawn until the model says so. */
@Immutable
data class RowSet(val shown: Boolean? = null, val soloed: Boolean? = null)

/** Which routines the Routines page shows (the core's `RoutineLayers`): its Layers sheet. */
@Immutable
data class RoutineLayersModel(
    val todayOnly: Boolean,
    val kinds: kotlin.collections.List<RoutineLayerRow>,
    val categories: kotlin.collections.List<RoutineLayerRow>,
    val lists: kotlin.collections.List<RoutineLayerRow>,
    /** Headings over the categories and the lists. */
    val titled: Boolean,
    /** How many rows are off. */
    val hidden: Int,
    val showAll: LayerAct,
    val hideAll: LayerAct,
) {
    /** The rows as the sheet's taps [set] them, until the core's model says so ([RowSet]). */
    fun with(set: Map<String, RowSet>): RoutineLayersModel {
        if (set.isEmpty()) return this
        fun rows(rs: kotlin.collections.List<RoutineLayerRow>) = rs.map { r ->
            val s = set[r.key] ?: return@map r
            r.copy(shown = s.shown ?: r.shown, soloed = s.soloed ?: r.soloed)
        }
        return copy(kinds = rows(kinds), categories = rows(categories), lists = rows(lists))
    }

    /** The rows in [set] this model already agrees with (its taps came through). */
    fun agrees(set: Map<String, RowSet>): Set<String> = (kinds + categories + lists)
        .filter { r -> set[r.key]?.let { (it.shown == null || it.shown == r.shown) && (it.soloed == null || it.soloed == r.soloed) } == true }
        .map { it.key }
        .toSet()

    companion object {
        val EMPTY = RoutineLayersModel(false, emptyList(), emptyList(), emptyList(), false, 0, LayerAct.NONE, LayerAct.NONE)

        private fun JSONObject.text(key: String): String? = if (!has(key) || isNull(key)) null else getString(key)

        private fun JSONArray.objects() = (0 until length()).map { getJSONObject(it) }

        private fun JSONArray.strings() = (0 until length()).map { getString(it) }

        private fun JSONObject.strings(key: String): kotlin.collections.List<String>? =
            if (!has(key) || isNull(key)) null else getJSONArray(key).strings()

        private fun JSONObject.list(key: String) = strings(key) ?: emptyList()

        fun act(o: JSONObject): LayerAct {
            val hidden = o.getJSONObject("hidden")
            val solo = o.optJSONObject("solo")?.let { SoloChange(it.text("clear"), it.list("add"), it.list("remove")) }
            val kinds = o.optJSONObject("kindsHidden")?.let { KindsChange(it.strings("set"), it.list("add"), it.list("remove")) }
            return LayerAct(hidden.getJSONArray("show").strings(), hidden.getJSONArray("hide").strings(), solo, kinds)
        }

        private fun mark(m: JSONObject): RoutineLayerMark = when (val kind = m.getString("mark")) {
            "kind" -> RoutineLayerMark.Kind(m.getString("kind"))
            "category" -> RoutineLayerMark.Category
            "noCategory" -> RoutineLayerMark.NoCategory
            "sharedWithMe" -> RoutineLayerMark.SharedWithMe
            "mine" -> RoutineLayerMark.Mine
            "area" -> RoutineLayerMark.Area(m.getBoolean("shared"), m.optJSONObject("icon")?.let(::listGlyph), m.text("color"), m.optBoolean("legacy"))
            "list" -> RoutineLayerMark.List(listGlyph(m.getJSONObject("icon")), m.text("color"))
            "people" -> RoutineLayerMark.People
            // A mark this app doesn't know (a newer core's) fails the parse, as a missing field does.
            else -> throw org.json.JSONException("unknown layer mark $kind")
        }

        private fun row(r: JSONObject) = RoutineLayerRow(
            key = r.getString("key"),
            name = r.text("name"),
            mark = mark(r.getJSONObject("mark")),
            shown = r.getBoolean("shown"),
            soloed = r.getBoolean("soloed"),
            heading = r.getBoolean("heading"),
            nested = r.getBoolean("nested"),
            show = act(r.getJSONObject("show")),
            hide = act(r.getJSONObject("hide")),
            only = r.optJSONObject("only")?.let(::act),
            solo = act(r.getJSONObject("solo")),
            unsolo = act(r.getJSONObject("unsolo")),
            under = r.text("under"),
        )

        fun parse(json: JSONObject) = RoutineLayersModel(
            todayOnly = json.getBoolean("todayOnly"),
            kinds = json.getJSONArray("kinds").objects().map(::row),
            categories = json.getJSONArray("categories").objects().map(::row),
            lists = json.getJSONArray("lists").objects().map(::row),
            titled = json.getBoolean("titled"),
            hidden = json.getInt("hidden"),
            showAll = act(json.getJSONObject("showAll")),
            hideAll = act(json.getJSONObject("hideAll")),
        )
    }
}
