package com.ensydo.nativeapp.widget

import com.ensydo.nativeapp.nav.Route
import java.time.LocalDate
import org.json.JSONObject

/** What a list widget is of (the core's `GlancePlace`, crates/ensydo-core/src/screens/glance_list.rs): a [list], the Inbox, Today or Upcoming. */
data class GlancePlace(val kind: Kind, val list: String = "") {
    enum class Kind(val key: String) { List("list"), Inbox("inbox"), Today("today"), Upcoming("upcoming") }

    /** The core's screen of it. */
    val key: String
        get() = JSONObject().put("screen", "glanceList")
            .put("place", JSONObject().put("kind", kind.key).apply { if (kind == Kind.List) put("id", list) })
            .toString()

    /** As it's kept and handed on: `today`, `list:<id>`. */
    val text: String get() = if (kind == Kind.List) "$LIST$list" else kind.key

    /** Its page, as the app's links name it. */
    val path: String get() = if (kind == Kind.List) "l/$list" else kind.key

    /** The day a task added into it starts when none was typed, as the app's own + gives it (the core's add.rs). */
    fun start(today: LocalDate = LocalDate.now()): String = when (kind) {
        Kind.Today -> today.toString()
        Kind.Upcoming -> today.plusDays(1).toString()
        else -> ""
    }

    /** Its page in the app. */
    fun route(): Route = when (kind) {
        Kind.List -> Route.List(list)
        Kind.Inbox -> Route.Inbox
        Kind.Today -> Route.Today
        Kind.Upcoming -> Route.Upcoming
    }

    companion object {
        private const val LIST = "list:"

        private val ID = Regex("[0-9A-Za-z-]+")

        /** [text] read back; null: no place. */
        fun of(text: String?): GlancePlace? = when {
            text == null -> null
            text.startsWith(LIST) -> text.removePrefix(LIST).takeIf(ID::matches)?.let { GlancePlace(Kind.List, it) }
            else -> Kind.entries.firstOrNull { it != Kind.List && it.key == text }?.let { GlancePlace(it) }
        }
    }
}
