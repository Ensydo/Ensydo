package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

/**
 * The detail actions chosen for the card's band (Settings › Appearance, the core's
 * `detailShown`) that are entries of the card's ⋯ here, by the web's id (TaskDetailFooter.svelte's
 * `quickAction`), split around the checklist toggle as the web's row has them: [before] it
 * (priority, assign, tags) and [after] it (follow, pin, copy link, duplicate). When, deadline,
 * checklist and attach are the band's own buttons; one ⋯ doesn't offer here isn't drawn.
 */
data class CardQuick(val before: List<Pair<String, CardMenuEntry>>, val after: List<Pair<String, CardMenuEntry>>) {
    companion object {
        /** The web's id → the card's ⋯ entry's. */
        private val ENTRY = mapOf(
            "priority" to "priority",
            "assign" to "assign",
            "tags" to "tags",
            "follow" to "follow",
            "pin" to "pin",
            "link" to "copy-link",
            "duplicate" to "duplicate",
        )
        private val BEFORE = setOf("priority", "assign", "tags")

        /** [shown] drawn from [entries] (the first of each id); a done task's Pin isn't (as on the web). */
        fun of(shown: List<String>, entries: List<CardMenuEntry>, done: Boolean): CardQuick {
            val picked = shown.mapNotNull { id ->
                if (id == "pin" && done) return@mapNotNull null
                val entry = ENTRY[id]?.let { e -> entries.firstOrNull { it.id == e } } ?: return@mapNotNull null
                id to entry
            }
            return CardQuick(picked.filter { it.first in BEFORE }, picked.filter { it.first !in BEFORE })
        }
    }
}

/** The [CardQuick] buttons: icon-only, as ⋯ beside them (40 wide, a 22 icon), `quick-<id>` each. */
// @feature:tasks.detail-actions
@Composable
fun CardQuickButtons(entries: List<Pair<String, CardMenuEntry>>, onPick: (CardMenuEntry) -> Unit) {
    val c = LocalColors.current
    for ((id, e) in entries) {
        Box(
            Modifier
                .size(width = 40.dp, height = 44.dp)
                .tap { onPick(e) }
                .testTag("quick-$id")
                .semantics { contentDescription = e.label },
            contentAlignment = Alignment.Center,
        ) { Ico(e.icon, e.tint ?: c.mutedForeground, 22.dp, fillAlpha = if (e.tint != null) 1f else 0f) }
    }
}
