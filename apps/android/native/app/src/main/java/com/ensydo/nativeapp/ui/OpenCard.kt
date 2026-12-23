package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.ViewModel

/**
 * The card that's open, for the time the screen is built again: turning the phone starts a new
 * activity (its [Chrome] too), and this outlives it, as the selection and the pages do.
 */
// @feature:tasks.open-details
class OpenCard : ViewModel() {
    private var open: CardRequest? = null

    /**
     * What the card is opened with again: as it stands, without a ride, its menu, its dictation or
     * the text it began with (a new task's own comes back from its kept draft).
     */
    fun again(): CardRequest? = open?.copy(origin = CardOrigin.None, more = false, listen = false, selectTitle = false, text = "", still = true)

    fun shows(card: CardRequest?) {
        open = card
    }

    /** Its task's title was saved: opened again, it shows that one. */
    fun renamed(id: String, title: String) {
        val card = open ?: return
        val task = card.task?.takeIf { it.id == id } ?: return
        open = card.copy(task = task.copy(title = title))
    }
}

/** Opens the card [kept] holds again on a screen built anew, then follows which one is open. */
@Composable
internal fun KeepCardOpen(ui: Chrome, kept: OpenCard) {
    LaunchedEffect(ui, kept) {
        if (ui.card == null) ui.card = kept.again()
        snapshotFlow { ui.card }.collect(kept::shows)
    }
}
