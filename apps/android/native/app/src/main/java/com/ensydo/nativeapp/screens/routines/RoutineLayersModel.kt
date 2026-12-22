package com.ensydo.nativeapp.screens.routines

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.listGlyph
import org.json.JSONArray
import org.json.JSONObject

/**
 * What a tap on a switch changes, as the core worked it out
 * (crates/ensydo-core/src/screens/routine_layers.rs `LayerAct`): the keys the settings record's
 * `habitsHidden` shows again and hides (sent back to the core), and this device's solos and kinds
 * switched off after it (null: as they are), kept here in the page's look.
 */
@Immutable
data class LayerAct(
    val show: List<String>,
    val hide: List<String>,
    val solo: List<String>?,
    val kindsHidden: List<String>?,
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

    /** An area's heading ([shared]: "Shared with you"). */
    data class Area(val shared: Boolean) : RoutineLayerMark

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
    val toggle: LayerAct,
    /** "Show only this"; null for an area's heading. */
    val only: LayerAct?,
    val solo: LayerAct,
)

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
    companion object {
        val EMPTY = RoutineLayersModel(false, emptyList(), emptyList(), emptyList(), false, 0, LayerAct.NONE, LayerAct.NONE)

        private fun JSONObject.text(key: String): String? = if (!has(key) || isNull(key)) null else getString(key)

        private fun JSONArray.objects() = (0 until length()).map { getJSONObject(it) }

        private fun JSONArray.strings() = (0 until length()).map { getString(it) }

        private fun JSONObject.strings(key: String): kotlin.collections.List<String>? =
            if (!has(key) || isNull(key)) null else getJSONArray(key).strings()

        fun act(o: JSONObject): LayerAct {
            val hidden = o.getJSONObject("hidden")
            return LayerAct(hidden.getJSONArray("show").strings(), hidden.getJSONArray("hide").strings(), o.strings("solo"), o.strings("kindsHidden"))
        }

        private fun mark(m: JSONObject): RoutineLayerMark = when (val kind = m.getString("mark")) {
            "kind" -> RoutineLayerMark.Kind(m.getString("kind"))
            "category" -> RoutineLayerMark.Category
            "noCategory" -> RoutineLayerMark.NoCategory
            "sharedWithMe" -> RoutineLayerMark.SharedWithMe
            "mine" -> RoutineLayerMark.Mine
            "area" -> RoutineLayerMark.Area(m.getBoolean("shared"))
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
            toggle = act(r.getJSONObject("toggle")),
            only = r.optJSONObject("only")?.let(::act),
            solo = act(r.getJSONObject("solo")),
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
