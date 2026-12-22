package com.ensydo.nativeapp.screens.settings

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenViewModel
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.listGlyph
import org.json.JSONObject

/** A list template (the core's `templates.rs` `TemplateRow`). */
@Immutable
data class TemplateRow(
    val id: String,
    /** As stored; empty: "Untitled". */
    val name: String,
    val icon: ListGlyph?,
    /** Its icon as stored (`lucide:plane`), for a list made from it; null: the default. */
    val storedIcon: String?,
    val color: String?,
    /** The tasks a list made from it gets, subtasks apart. */
    val tasks: Int,
)

/** Settings › Templates (the core's `templates` screen): the user's templates, in their order. */
@Immutable
data class TemplatesModel(val templates: List<TemplateRow>) {
    companion object {
        /** The core's screen key. */
        const val KEY = """{"screen":"templates"}"""

        /** Parses the core's model; off the main thread ([TemplatesViewModel]). */
        fun parse(json: JSONObject): TemplatesModel {
            val all = json.getJSONArray("templates")
            val text = { o: JSONObject, k: String -> o.optString(k).takeUnless { o.isNull(k) || it.isEmpty() } }
            return TemplatesModel(
                (0 until all.length()).map { i ->
                    val t = all.getJSONObject(i)
                    TemplateRow(
                        id = t.getString("id"),
                        name = t.optString("name"),
                        icon = t.optJSONObject("icon")?.let(::listGlyph),
                        storedIcon = text(t, "storedIcon"),
                        color = text(t, "color"),
                        tasks = t.optInt("tasks"),
                    )
                },
            )
        }
    }
}

/** The core's templates screen, parsed off the main thread. */
class TemplatesViewModel(screens: ScreenSource) : ScreenViewModel<TemplatesModel>(screens, TemplatesModel.KEY) {
    override fun parse(json: JSONObject) = TemplatesModel.parse(json)
}
