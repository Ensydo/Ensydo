package com.ensydo.nativeapp.ui

import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import com.ensydo.nativeapp.AddEnds
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.NewCard
import com.ensydo.nativeapp.NewTaskDraft
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

// Shift+Enter keeps adding (the web's NewTaskDraft `submit(again)`): a new task's title on a
// hardware keyboard adds it, and the next card opens right below it once the core has added it.

/** A new task's add with its title, the words kept as text and its draft (the card's `onSaveNew`); [sent] runs once it's on its way, not when nothing was sent. */
typealias AddNew = (title: String, kept: List<String>, draft: NewTaskDraft, sent: () -> Unit) -> Unit

/**
 * A title's keys on a hardware keyboard (the web's `titleKeys`): Enter ([onSave], Ctrl+Enter too),
 * in a new task's title Shift+Enter ([onAgain]); Alt+Enter keeps a marked word as text ([onKeep],
 * null: no marks, it saves), Tab goes on to the description ([onTab], null: none). True when it's
 * one of them.
 */
// @feature:keys.title-fields
internal fun enterKey(
    e: KeyEvent,
    isNew: Boolean,
    onSave: () -> Unit,
    onAgain: () -> Unit,
    onTab: (() -> Unit)? = null,
    onKeep: (() -> Unit)? = null,
): Boolean {
    if (e.key == Key.Tab && onTab != null && !e.isShiftPressed && !e.isAltPressed && !e.isCtrlPressed && !e.isMetaPressed) {
        if (e.type == KeyEventType.KeyDown) onTab()
        return true
    }
    if (e.key != Key.Enter && e.key != Key.NumPadEnter) return false
    // (Its key up too, so no line break gets in.)
    if (e.type != KeyEventType.KeyDown) return true
    when {
        e.isAltPressed && onKeep != null -> onKeep()
        e.isShiftPressed && isNew -> onAgain()
        else -> onSave()
    }
    return true
}

/**
 * The mark Alt+Enter keeps as text with the cursor at [at] (the web's `unmarkAtCursor`): the one
 * it's in, else the last one before it, else the first.
 */
// @feature:keys.title-fields
internal fun markAtCursor(marks: List<QuickMark>, at: Int): QuickMark? =
    marks.firstOrNull { it.start <= at && at <= it.end } ?: marks.lastOrNull { it.end <= at } ?: marks.firstOrNull()

/** A title field's keys ([enterKey]). */
internal fun Modifier.enterKeys(
    isNew: Boolean,
    onSave: () -> Unit,
    onAgain: () -> Unit,
    onTab: (() -> Unit)? = null,
    onKeep: (() -> Unit)? = null,
): Modifier = onPreviewKeyEvent { enterKey(it, isNew, onSave, onAgain, onTab, onKeep) }

/**
 * A new task's card's side of Shift+Enter: it adds once, however often it's pressed (the next
 * card takes over); where tasks don't chain ([fire]'s `add` null) or nothing's written, it closes.
 */
// @feature:tasks.add-again
internal class AddAgain {
    /** It's being added: nothing on the card adds it again. */
    var fired = false
        private set

    /** [draft]: what's on the card once its notes have caught up (title, kept words, draft); [sent]: it's being added. */
    fun fire(scope: CoroutineScope, add: AddNew?, close: () -> Unit, sent: () -> Unit, draft: suspend () -> Triple<String, List<String>, NewTaskDraft>?) {
        if (add == null) return close()
        if (fired) return
        fired = true
        scope.launch {
            val (title, kept, d) = draft() ?: return@launch close()
            add(title, kept, d, sent)
        }
    }
}

/** How long the next card waits for the core's add before it gives up (and the card closes). */
internal const val ADD_AGAIN_WAIT_MS = 10_000L

/**
 * The app's side of Shift+Enter: [send]s the add and waits for its end ([ends]); the next card,
 * right below the task added, in its section; null when nothing was sent (blank, locked), the add
 * failed or it took too long, so the card closes rather than waiting for an end that won't come.
 */
// @feature:tasks.add-again
internal suspend fun nextCard(req: CardRequest, ends: AddEnds, send: () -> Boolean): CardRequest? = coroutineScope {
    // Listened for before it's sent, so its end can't be missed.
    val added = async(start = CoroutineStart.UNDISPATCHED) { ends.next() }
    if (!send()) {
        added.cancel()
        return@coroutineScope null
    }
    val id = withTimeoutOrNull(ADD_AGAIN_WAIT_MS) { added.await() }
    added.cancel()
    // (It stands where this one does, as large, with what was typed after this one was sent.)
    id?.let {
        CardRequest(
            null, req.origin as? CardOrigin.Plus ?: CardOrigin.None, section = req.section, beside = Beside(it, before = false, group = req.beside?.group), pinned = req.pinned,
            still = true, full = req.hand.full(), text = req.hand.late(),
        )
    }
}

/**
 * A new task's card's Shift+Enter ([AddNew]): in a list ([inList]; not a note's card, a view or
 * the calendar, as on the web), the task is added and the next card follows once the core has
 * added it, for a task right below it ([nextCard]). Null where tasks don't chain (Enter's close).
 */
// @feature:tasks.add-again
internal fun AppViewModel.addAgain(ui: Chrome, req: CardRequest, inList: Boolean, scope: CoroutineScope, picks: DraftPicks?, card: NewCard? = null): AddNew? {
    if (req.note || req.at != null || req.inbox || !inList) return null
    return { title, kept, draft, sent ->
        scope.launch {
            val d = draft.copy(picks = picks?.settled() ?: draft.picks)
            val next = nextCard(req, addEnds) { addTask(title, req.section, null, kept, d, beside = req.beside, pinned = req.pinned, card = card).also { if (it) sent() } }
            // (Still this card: else it was closed, or is on its way out, or another opened meanwhile.)
            if (ui.card?.nonce == req.nonce && !req.hand.leaving) ui.card = next?.inPlace(ui, req)
        }
    }
}

/** The next card, when the one before ([req]) stood for a place in the list: open already, for the place right below the task added. */
// @feature:tasks.add-drag-plus
internal fun CardRequest.inPlace(ui: Chrome, req: CardRequest): CardRequest {
    val place = (req.origin as? CardOrigin.Spot)?.place?.next(beside?.id ?: return this) ?: return this
    ui.place = place
    return copy(origin = CardOrigin.Spot(place))
}

/** What a new task's open card tells the next one ([nextCard]). */
// @feature:tasks.add-again
internal class CardHand {
    /** It's on its way out: no other follows. */
    var leaving = false

    /** How high it was as it opened (px), if it fills the screen now; else 0. */
    var full: () -> Float = { 0f }

    /** It goes without closing (another task opens in its place beside the list): what's typed in it is saved now. */
    var left: () -> Unit = {}

    /** What was typed into its title after it was sent. */
    var late: () -> String = { "" }
}

/** What was typed into the title [sent] since, which is [now]; nothing when what was sent itself was changed. */
internal fun typedSince(sent: String, now: String): String = if (now.startsWith(sent)) now.substring(sent.length).trimStart() else ""

/** Ctrl+Enter in a field under the title (its description): [onFinish], saved and closed, as the web's. */
// @feature:keys.title-fields
internal fun Modifier.finishKey(onFinish: () -> Unit): Modifier = onPreviewKeyEvent { e ->
    if ((e.key != Key.Enter && e.key != Key.NumPadEnter) || !(e.isCtrlPressed || e.isMetaPressed)) return@onPreviewKeyEvent false
    if (e.type == KeyEventType.KeyDown) onFinish()
    true
}
