package com.ensydo.nativeapp.screens.history

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import com.ensydo.nativeapp.core.UndoToast
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * How long a new draft has to stay one before it's told (the web's `Drafts.TELL_AFTER_MS`): the
 * core keeps a moved task's changes first and brings them over to the moved copy a moment later in
 * the same sync, which is no draft.
 */
const val DRAFT_TELL_AFTER_MS = 1500L

/** The toast's `call` for a new draft's note: its one button is Show, which opens it in History › Drafts. */
const val DRAFT_KEPT_CALL = "drafts"

/** A new draft's note ([KeptDraft]): `draftMoved`, `draftGone`, `draftLost` or `draftDeleted`, with its title and its id to show. */
fun draftKeptToast(d: KeptDraft) = UndoToast(
    undo = 0,
    kind = when {
        d.moved -> "draftMoved"
        d.gone -> "draftGone"
        d.lost -> "draftLost"
        else -> "draftDeleted"
    },
    count = 1,
    call = DRAFT_KEPT_CALL,
    name = d.title,
    task = d.id,
)

/**
 * Tells a draft this device kept that's new since the last look (the web's `Drafts.#tell`): the
 * newest of them still kept [DRAFT_TELL_AFTER_MS] later. Those there at the first look ([kept]
 * read once) aren't told: they were before, or are older than this app. A change meanwhile doesn't
 * cancel the wait (every sync is one): the drafts are looked at again when it's over.
 */
// @feature:tasks.unsaved-drafts
@Composable
fun TellKeptDrafts(kept: List<KeptDraft>?, onTell: (KeptDraft) -> Unit) {
    val scope = rememberCoroutineScope()
    val now by rememberUpdatedState(kept)
    val tell by rememberUpdatedState(onTell)
    val known = remember { arrayOfNulls<Set<String>>(1) }
    LaunchedEffect(kept) {
        val ids = kept?.map { it.id } ?: return@LaunchedEffect
        val before = known[0]
        known[0] = ids.toSet()
        val fresh = if (before == null) emptyList() else ids.filter { it !in before }
        if (fresh.isEmpty()) return@LaunchedEffect
        scope.launch {
            delay(DRAFT_TELL_AFTER_MS)
            now?.firstOrNull { it.id in fresh }?.let(tell)
        }
    }
}
