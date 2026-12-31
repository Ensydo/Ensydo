package com.ensydo.nativeapp.capture

import android.content.Intent
import com.ensydo.nativeapp.widget.GlancePlace

/**
 * What the Capacitor app's intents ask of its MainActivity (`com.ensydo.app.MainActivity`, an alias
 * of this app's): the launcher's shortcuts, those pinned to a home screen before the update in
 * place included, the notifications it left, and quick add's Open in the app.
 */
sealed interface OldIntents {
    /** A view, a task or a page of Settings, as the web's link to it. */
    data class Link(val url: String) : OldIntents

    /** A list widget's list, by its ID: a link names a list by a code, which only the core knows ([com.ensydo.nativeapp.links.LinkOpener.openList]). */
    data class OpenList(val id: String) : OldIntents

    /** The new task card for the Inbox, or for [place] (a list widget's), with [text] typed already. */
    data class NewTask(val text: String, val place: GlancePlace? = null) : OldIntents

    companion object {
        /** A task, by its ID. */
        const val TASK = "com.ensydo.app.OPEN_TASK"
        const val VIEW = "com.ensydo.app.OPEN_VIEW"
        const val DRAFT = "com.ensydo.app.OPEN_DRAFT"
        const val SETTINGS = "com.ensydo.app.OPEN_SETTINGS"
        const val ADD = "com.ensydo.app.ADD_TASK"

        /** A list widget's place ([GlancePlace.text]): its page, or with [DRAFT] where the task goes. */
        const val PLACE = "com.ensydo.app.PLACE"

        private const val WEB = "https://app.ensydo.com"

        /** Any app can send these: only a plain name becomes part of a link. */
        private val NAME = Regex("[a-z]+")

        private val ID = Regex("[0-9A-Za-z-]+")

        /** What [intent] asks for, taken off it (not again when the activity is made anew); null: nothing, or handed over again by Recents. */
        fun take(intent: Intent?): OldIntents? {
            if (intent == null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return null
            val task = intent.getStringExtra(TASK)
            val view = intent.getStringExtra(VIEW)
            val settings = intent.getStringExtra(SETTINGS)
            val add = intent.getStringExtra(ADD)
            val draft = intent.getStringExtra(DRAFT)
            val place = GlancePlace.of(intent.getStringExtra(PLACE))
            for (extra in listOf(TASK, VIEW, SETTINGS, ADD, DRAFT, PLACE)) intent.removeExtra(extra)
            return when {
                task != null -> Link("$WEB/t/$task").takeIf { ID.matches(task) }
                view != null -> Link("$WEB/$view").takeIf { NAME.matches(view) }
                settings != null -> Link("$WEB/settings/$settings").takeIf { NAME.matches(settings) }
                add != null -> NewTask("")
                draft != null -> NewTask(draft, place)
                place?.kind == GlancePlace.Kind.List -> OpenList(place.list)
                place != null -> Link("$WEB/${place.kind.key}")
                else -> null
            }
        }
    }
}
