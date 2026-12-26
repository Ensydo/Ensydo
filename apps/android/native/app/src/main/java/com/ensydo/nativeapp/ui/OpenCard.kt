package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.IntSize
import androidx.lifecycle.ViewModel

/**
 * The card that's open, for the time the screen is built again: another text size or language starts a new
 * activity (its [Chrome] too), and this outlives it, as the selection and the pages do.
 */
// @feature:tasks.open-details
class OpenCard : ViewModel() {
    private var open: CardRequest? = null

    /** Where the open card came from, which is where it stands, and the window that place is in. */
    private var from: Pair<IntSize, CardOrigin>? = null

    /**
     * What the card is opened with again: as it stands, without a ride, its menu, its dictation or
     * the text it began with (a new task's own comes back from its kept draft). In a [window] of
     * another size its row is elsewhere; back in the one it was opened in, it stands where it stood.
     */
    fun again(window: IntSize): CardRequest? {
        val origin = place(window)
        return open?.copy(origin = origin, more = false, listen = false, selectTitle = false, text = "", still = true, full = 0f)
    }

    /** Where the open card stands in a [window] of this size. */
    private fun place(window: IntSize): CardOrigin = from?.takeIf { it.first == window }?.second ?: CardOrigin.None

    /** [card], open in a [window] that changed around it: the same one, at its place there and with the title saved since. */
    fun moved(card: CardRequest, window: IntSize): CardRequest =
        card.moved(open?.takeIf { it.nonce == card.nonce }?.task ?: card.task, place(window))

    fun shows(card: CardRequest?, window: IntSize) {
        // (Opened again it's the same card: its first place counts. A place in the list goes with the screen.)
        if (card?.nonce != open?.nonce) from = card?.let { window to if (it.origin is CardOrigin.Spot) CardOrigin.None else it.origin }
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
internal fun KeepCardOpen(ui: Chrome, kept: OpenCard, window: IntSize = LocalWindowInfo.current.containerSize) {
    val size by rememberUpdatedState(window)
    LaunchedEffect(ui, kept) {
        if (ui.card == null) ui.card = kept.again(size)
        snapshotFlow { ui.card }.collect { kept.shows(it, size) }
    }
    // The window turned, folded or split around the open card: its row or the + is elsewhere now.
    val opened = remember(ui) { arrayOf(window) }
    LaunchedEffect(ui, window) {
        if (opened[0] == window) return@LaunchedEffect
        opened[0] = window
        val card = ui.card ?: return@LaunchedEffect
        ui.card = kept.moved(card, window)
    }
}
