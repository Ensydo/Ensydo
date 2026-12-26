package com.ensydo.nativeapp.capture

import android.content.Intent

/**
 * What the Capacitor app's intents ask of its MainActivity (`com.ensydo.app.MainActivity`, an alias
 * of this app's): the launcher's shortcuts, those pinned to a home screen before the update in
 * place included, and quick add's Open in the app.
 */
sealed interface OldIntents {
    /** A view or a page of Settings, as the web's link to it. */
    data class Link(val url: String) : OldIntents

    /** The new task card for the Inbox, with [text] typed already. */
    data class NewTask(val text: String) : OldIntents

    companion object {
        const val VIEW = "com.ensydo.app.OPEN_VIEW"
        const val DRAFT = "com.ensydo.app.OPEN_DRAFT"
        const val SETTINGS = "com.ensydo.app.OPEN_SETTINGS"
        const val ADD = "com.ensydo.app.ADD_TASK"

        private const val WEB = "https://app.ensydo.com"

        /** Any app can send these: only a plain name becomes part of a link. */
        private val NAME = Regex("[a-z]+")

        /** What [intent] asks for, taken off it (not again when the activity is made anew); null: nothing, or handed over again by Recents. */
        fun take(intent: Intent?): OldIntents? {
            if (intent == null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return null
            val view = intent.getStringExtra(VIEW)
            val settings = intent.getStringExtra(SETTINGS)
            val add = intent.getStringExtra(ADD)
            val draft = intent.getStringExtra(DRAFT)
            for (extra in listOf(VIEW, SETTINGS, ADD, DRAFT)) intent.removeExtra(extra)
            return when {
                view != null -> Link("$WEB/$view").takeIf { NAME.matches(view) }
                settings != null -> Link("$WEB/settings/$settings").takeIf { NAME.matches(settings) }
                add != null -> NewTask("")
                draft != null -> NewTask(draft)
                else -> null
            }
        }
    }
}
