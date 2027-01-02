package com.ensydo.nativeapp.ui

import android.os.Bundle
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.IntSize
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.CardModel
import com.ensydo.shared.Vault

/**
 * The card that's open, for the time the screen is built again: another text size or language starts a new
 * activity (its [Chrome] too), and this outlives it, as the selection and the pages do. Android ending the
 * app in the background doesn't take it either: which one it is is in the app's saved state ([saved]). Only that:
 * the system keeps that state in the clear, so nothing written is in it. The task's title comes from the core
 * ([namedAgain]), what's typed from where it's kept sealed ([com.ensydo.nativeapp.CardLines], [KeptDraftCard]).
 */
// @feature:tasks.open-details
class OpenCard(saved: SavedStateHandle = SavedStateHandle()) : ViewModel() {
    private var open: CardRequest? = saved.get<Bundle>(OPEN)?.let(::cardIn)

    /** Where the open card came from, which is where it stands, and the window that place is in. */
    private var from: Pair<IntSize, CardOrigin>? = null

    // (One on its way out isn't open any more: its closing stands still in the background.)
    init {
        saved.setSavedStateProvider(OPEN) { open?.takeIf { !it.hand.leaving }?.let(::bundleOf) ?: Bundle() }
    }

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
        open = card.moved(task.copy(title = title), card.origin)
    }
}

private const val OPEN = "openCard"

/** [card] for the app's saved state: which one it is and, of a new task's, where that goes. No text: the core has its task's. */
private fun bundleOf(card: CardRequest) = Bundle().apply {
    putLong("nonce", card.nonce)
    card.task?.let {
        putString("taskId", it.id)
        putBoolean("taskDone", it.done)
        putBoolean("taskCancelled", it.cancelled)
        putString("taskList", it.listId)
        putString("taskKind", it.kind)
        putString("taskParent", it.parent)
    }
    putString("inSection", card.section)
    putString("inList", card.list)
    putBoolean("note", card.note)
    putBoolean("pinned", card.pinned)
    putBoolean("inbox", card.inbox)
    card.at?.let { at ->
        putString("date", at.date)
        at.minute?.let { putInt("minute", it) }
        at.end?.let { putInt("end", it) }
        putBoolean("quarter", at.quarter)
    }
    card.beside?.let { beside ->
        putString("beside", beside.id)
        putBoolean("before", beside.before)
        beside.group?.let {
            putString("group", it.kind)
            putString("groupDate", it.date)
            putString("groupList", it.listId)
            putInt("groupPriority", it.priority)
            // A tag is the user's word: sealed. (Without a key to seal it with, it goes to the end of the page.)
            it.tag?.let { tag -> runCatching { Vault.seal(tag, first = false) }.onSuccess { s -> putString("groupTag", s) }.onFailure { remove("beside") } }
        }
    }
}

/** The card [bundleOf] saved; null: none was open. */
private fun cardIn(b: Bundle): CardRequest? {
    if (!b.containsKey("nonce")) return null
    fun int(key: String) = if (b.containsKey(key)) b.getInt(key) else null
    val tag = b.getString("groupTag")?.let { runCatching { Vault.open(it) }.getOrNull() }
    return CardRequest(
        task = b.getString("taskId")?.let {
            TaskRow(it, "", b.getBoolean("taskDone"), b.getString("taskList"), kind = b.getString("taskKind") ?: "task", cancelled = b.getBoolean("taskCancelled"), parent = b.getString("taskParent"))
        },
        origin = CardOrigin.None,
        nonce = b.getLong("nonce"),
        section = b.getString("inSection"),
        list = b.getString("inList"),
        at = b.getString("date")?.let { CalendarSpot(it, int("minute"), int("end"), b.getBoolean("quarter")) },
        note = b.getBoolean("note"),
        // (With no task beside, in an empty group, its id is null.)
        beside = if (b.containsKey("beside") && (tag != null || !b.containsKey("groupTag"))) {
            Beside(b.getString("beside"), b.getBoolean("before"), b.getString("group")?.let { PlusGroup(it, b.getString("groupDate"), b.getString("groupList"), b.getInt("groupPriority"), tag) })
        } else {
            null
        },
        pinned = b.getBoolean("pinned"),
        inbox = b.getBoolean("inbox"),
        back = true,
    )
}

/**
 * Whether [req]'s card can be drawn: one back after Android ended the app has no title until the core's [card] is
 * here, and what's typed over an empty one would replace the task's.
 */
@Composable
internal fun namedAgain(ui: Chrome, req: CardRequest, card: CardModel?): Boolean {
    var named by remember { mutableStateOf(!req.back || req.task == null || req.task.title.isNotEmpty()) }
    LaunchedEffect(card != null) {
        if (named || card == null) return@LaunchedEffect
        ui.card = req.moved(req.task?.copy(title = card.title), req.origin)
        named = true
    }
    return named
}

/** Opens the card [kept] holds again on a screen built anew (not where nobody's signed in: [reopen]), then follows which one is open. */
@Composable
internal fun KeepCardOpen(ui: Chrome, kept: OpenCard, window: IntSize = LocalWindowInfo.current.containerSize, reopen: Boolean = true) {
    val size by rememberUpdatedState(window)
    LaunchedEffect(ui, kept) {
        if (ui.card == null && reopen) ui.card = kept.again(size)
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
