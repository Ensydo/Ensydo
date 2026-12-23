package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import com.ensydo.nativeapp.ui.dates.QuickDay
import com.ensydo.nativeapp.ui.dates.WhenPage
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow

/**
 * The open task's menu keys (KeyShortcuts, the web's lib/task-keys.ts): the entry's id as the web
 * names it (`checklist`, `tag`, `pin`…), for the open card, which picks it as its ⋯ menu would.
 */
// @feature:keys.task-menu-keys
val LocalCardKey = staticCompositionLocalOf<Flow<String>> { emptyFlow() }

/** Esc on a new task's card ([LocalCardKey]): it's thrown away, nothing added (the web's `dropNewCard`). */
const val CARD_DROP = "drop"

/** The menu key pressed on this card, until it's picked ([CardKeyPick]); null: none. Only while [on]. */
@Composable
internal fun rememberCardKey(on: Boolean): MutableState<String?> {
    val keyed = remember { mutableStateOf<String?>(null) }
    val keys = LocalCardKey.current
    if (on) LaunchedEffect(keys) { keys.collect { keyed.value = it } }
    return keyed
}

/** The card's ⋯ entry the web's menu entry [id] is here (and in its pages: Attach's files); null: none. */
internal fun cardEntryFor(id: String, menu: List<CardMenuEntry>): CardMenuEntry? {
    val ids = when (id) {
        "tag" -> listOf("tags")
        "assignee" -> listOf("assign")
        "attach" -> listOf("attach-files")
        "draw" -> listOf("drawing")
        "link" -> listOf("copy-link")
        "convert" -> listOf("to-note", "to-task")
        else -> listOf(id)
    }
    return (menu + menu.flatMap { it.sub }).firstOrNull { it.id in ids && it.enabled && it.sub.isEmpty() }
}

/**
 * Picks the entry of the menu key [keyed] holds, as the ⋯ menu would ([pick]), then lets it go:
 * When and Deadline open their pages ([onWhen]), Evening is the quick day ([days], [onDay]); what
 * this card has no entry for, or a greyed out one (a drawing, Dm6amjU1), does nothing. [CARD_DROP] throws
 * a new task's card away ([onDrop]).
 */
@Composable
internal fun CardKeyPick(
    keyed: MutableState<String?>,
    menu: List<CardMenuEntry>,
    onWhen: ((WhenPage) -> Unit)?,
    days: List<QuickDay>,
    onDay: ((QuickDay) -> Unit)?,
    onDrop: (() -> Unit)? = null,
    pick: (CardMenuEntry) -> Unit,
) {
    val id = keyed.value ?: return
    LaunchedEffect(id) {
        keyed.value = null
        when (id) {
            "when" -> onWhen?.invoke(WhenPage.Main)
            "deadline" -> onWhen?.invoke(WhenPage.Deadline)
            "evening" -> days.firstOrNull { it.kind == "evening" }?.let { onDay?.invoke(it) }
            CARD_DROP -> onDrop?.invoke()
            else -> cardEntryFor(id, menu)?.let(pick)
        }
    }
}
