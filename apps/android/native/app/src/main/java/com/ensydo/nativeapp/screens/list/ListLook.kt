package com.ensydo.nativeapp.screens.list

import androidx.compose.runtime.Immutable
import org.json.JSONObject

/**
 * A list's View options as the core's `ViewConfig` writes them (crates/ensydo-core/src/screens/arrange.rs):
 * the wire names (`section`, `due`, `asc`, ...), kept as the core spells them.
 */
@Immutable
data class ViewConfig(val group: String, val sort: String, val dir: String) {
    fun toJson(): JSONObject = JSONObject().put("group", group).put("sort", sort).put("dir", dir)

    companion object {
        private val GROUPS = setOf("none", "section", "due", "priority", "tag", "list", "changed")
        private val SORTS = setOf("manual", "due", "priority", "title", "changed")
        private val DIRS = setOf("asc", "desc")

        /** Null for a missing config or one with a value the core doesn't know (it would never publish the screen). */
        fun fromJson(o: JSONObject?): ViewConfig? {
            o ?: return null
            val group = o.optString("group").ifEmpty { return null }
            val sort = o.optString("sort").ifEmpty { return null }
            val dir = o.optString("dir").ifEmpty { return null }
            if (group !in GROUPS || sort !in SORTS || dir !in DIRS) return null
            return ViewConfig(group, sort, dir)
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
 * set is here; unset parts fall back as the core says.
 */
@Immutable
data class ListLook(
    val view: ViewConfig? = null,
    val showDone: Boolean? = null,
    val doneSection: Boolean? = null,
) {
    /** How completed tasks show under this look (off when unset). */
    val doneMode: DoneMode
        get() = when {
            showDone != true -> DoneMode.Off
            doneSection == true -> DoneMode.Section
            else -> DoneMode.Inline
        }

    val isEmpty: Boolean get() = view == null && showDone == null && doneSection == null

    /** The Completed chip's setting: written as the web does. Off leaves `doneSection` as it is. */
    fun withDoneMode(mode: DoneMode): ListLook = when (mode) {
        DoneMode.Off -> copy(showDone = false)
        DoneMode.Inline -> copy(showDone = true, doneSection = false)
        DoneMode.Section -> copy(showDone = true, doneSection = true)
    }

    /** Resets the filters (the Reset pill): completed tasks hidden again. */
    fun reset(): ListLook = copy(showDone = false)

    fun toJson(): JSONObject = JSONObject().also { o ->
        view?.let { o.put("view", it.toJson()) }
        showDone?.let { o.put("showDone", it) }
        doneSection?.let { o.put("doneSection", it) }
    }

    companion object {
        fun fromJson(o: JSONObject): ListLook = ListLook(
            view = ViewConfig.fromJson(o.optJSONObject("view")),
            showDone = if (o.has("showDone")) o.optBoolean("showDone") else null,
            doneSection = if (o.has("doneSection")) o.optBoolean("doneSection") else null,
        )
    }
}

/** The core's screen key for list [id] shown as [look] (omitted when empty: screens/mod.rs `ScreenKey::List`). */
fun listKey(id: String, look: ListLook): String {
    val o = JSONObject().put("screen", "list").put("id", id)
    if (!look.isEmpty) o.put("look", look.toJson())
    return o.toString()
}
