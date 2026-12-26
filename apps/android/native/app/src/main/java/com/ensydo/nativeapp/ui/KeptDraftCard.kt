package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.ensydo.nativeapp.CardFiles
import com.ensydo.nativeapp.DraftChecklist
import com.ensydo.nativeapp.DraftLine
import com.ensydo.nativeapp.KeptDraft
import com.ensydo.nativeapp.KeptDrafts
import com.ensydo.nativeapp.notes.NotesDraft
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** The web waits 300 ms after the last change before it saves a new task on the device. */
internal const val KEPT_SAVE_AFTER_MS = 300L

/**
 * A new task's card as what's kept reads and fills it (TaskCard.kt's fields): its title, the words
 * of it kept as text, its notes and its checklist. [set] sets the title and the checklist's mode.
 */
// @feature:tasks.draft-kept
internal class KeptFields(
    private val title: () -> String,
    private val ignored: MutableList<String>?,
    private val notes: NotesDraft,
    private val checklistMode: () -> Boolean,
    private val open: MutableList<DraftLine>,
    private val done: MutableList<DraftLine>,
    private val set: (title: String, checklistMode: Boolean) -> Unit,
) {
    // The lines filled in get ids of their own (the card's own are "d…").
    private var ids = 0

    /** What's written now. */
    fun written() = KeptDraft(title(), ignored?.toList().orEmpty(), notes.pending ?: notes.latest ?: "", checklistMode(), open + done)

    /** Fills the card with [d], or empties it (null), whatever it held. */
    fun fill(d: KeptDraft?) {
        notes.restart(d?.body.orEmpty())
        ignored?.run { clear(); addAll(d?.ignored.orEmpty()) }
        open.clear()
        done.clear()
        d?.lines?.forEach { (if (it.done) done else open) += it.copy(id = "k${ids++}") }
        set(d?.title.orEmpty(), d?.checklistMode == true)
    }

    /**
     * The checklist button: [on], the notes' checkbox lines become the checklist's; off, its lines
     * go into the notes, so nothing written is lost (the core's `draft_checklist`, by [ask], off the
     * main thread). [settle]: the notes editor's wait. What's written meanwhile counts: it's asked
     * again with it. Without an answer the checklist stays on as long as it has lines.
     */
    // @feature:tasks.checklist-mode
    suspend fun switchChecklist(on: Boolean, settle: suspend () -> Unit, ask: ((String) -> String?)?) {
        while (true) {
            settle()
            val was = written()
            if (was.checklistMode == on) return
            val answer = withContext(Dispatchers.Default) {
                val lines = JSONArray().apply { was.lines.forEach { put(JSONObject().put("text", it.text).put("done", it.done)) } }
                ask?.invoke(JSONObject().put("on", on).put("body", was.body).put("checklist", lines).toString())?.let(DraftChecklist::parse)
            }
            settle()
            val now = written()
            if (now.body != was.body || now.lines != was.lines) continue
            if (answer == null) {
                if (on || was.lines.none { it.text.isNotBlank() }) set(title(), on)
                return
            }
            if (answer.body != was.body) notes.restart(answer.body)
            // Those that were there stay the same ones; what the notes gave comes after them.
            val had = if (on) was.lines.size else 0
            if (!on) {
                open.clear()
                done.clear()
            }
            answer.lines.drop(had).forEach {
                val line = DraftLine("k${ids++}", it.text, it.done)
                (if (line.done) done else open) += line
            }
            set(title(), on)
            return
        }
    }
}

/**
 * A new task's card and what's kept of new tasks ([KeptDrafts]), the web's NewTaskDraft with
 * `keptDrafts`: the card starts with the one given up last time (its chip, while [restoredAs],
 * offers to start empty instead), saves what's written as it's written, and when it closes keeps
 * it (given up) or lets it go (added). Once its account has signed out, it keeps and saves nothing.
 */
// @feature:tasks.draft-kept
@Stable
class KeptDraftCard(
    private val store: KeptDrafts,
    /** The list it goes to (a kept one's assignee only holds there, as the web's `listId`). */
    private val list: String?,
    /** Its picks: kept with it, and given back to the core on a restore. */
    private val picks: DraftPicks?,
    /** It starts with something of its own (the notification's Speak): the kept one isn't taken (the web's `ownStart`). */
    private var ownStart: Boolean = false,
    /** Its files: kept with it, and taken over on a restore. */
    internal val files: CardFiles? = null,
) {
    /** The account it was opened for: signed out since, nothing more is kept or saved. */
    private val account = store.account

    /** It started with the one kept (or took it once read), until the user starts empty. */
    var restored = false
        private set

    /** The restored one as it came back, while it's untouched: its chip shows until it's changed. */
    var restoredAs: KeptDraft? by mutableStateOf(null)
        private set

    /** The one it was restored from, for as long as it's the one kept. */
    private var restoredFrom: KeptDraft? = null

    /** The restored one's picks once the core has answered them: another answer after is a pick. */
    private var restoredPicks: String? = null

    /** The restored one's files: others after are the user's. */
    private var restoredFiles: List<String> = emptyList()

    /** Saved on the device at least once: the file holds this one until it's done with. */
    private var saved = false

    /** Added or given up: nothing more is saved. */
    private var ended = false

    /** The card's fields, once it's drawn ([KeptDraftEffects]). */
    internal var fields: KeptFields? = null

    private val written get() = fields?.written() ?: KeptDraft("")

    /** What's kept, as read. */
    internal val storeValue get() = store.value

    /** The picks now, as the core answered them (snapshot state). */
    internal val picksNow: String get() = picks?.picks ?: "{}"

    /** Takes the one kept, if there is one and nothing's written here yet; whether it did. */
    internal fun restore(): Boolean {
        val k = store.value.value ?: return false
        if (ended || ownStart || restored || written.hasContent || !files?.ids().isNullOrEmpty()) return false
        fields?.fill(k)
        picks?.restore(k.picks)
        k.files?.let { files?.take(it) }
        restoredFiles = files?.ids().orEmpty()
        // Written for another list: its assignee isn't one here.
        if (k.list != list) picks?.assign(null)
        restored = true
        restoredAs = k
        restoredFrom = k
        return true
    }

    /** Waits for the restore's picks to be answered: from then on, a change of them is the user's. */
    internal suspend fun settle() {
        restoredPicks = picks?.settled() ?: "{}"
    }

    /** A change to what's written: the chip goes once it's no longer the restored one. */
    internal fun changed(written: KeptDraft) {
        val r = restoredAs ?: return
        if (!written.sameText(r)) restoredAs = null
    }

    /** The picks the core answered: the chip goes once they're not the restored one's. */
    internal fun picked(p: String) {
        val r = restoredPicks ?: return
        if (p != r) restoredAs = null
    }

    /** Its files changed: the chip goes once they're not the restored one's. */
    internal fun attached() {
        if (files?.ids().orEmpty() != restoredFiles) restoredAs = null
    }

    /** Saves what's written on the device as it is now: the app killed in the background mustn't lose it. */
    internal fun save() {
        if (ended) return
        val d = withPicks(written)
        if (!saved && !d.hasContent) return
        saved = true
        store.save(d, account)
    }

    /**
     * Closed, [added] or not, once its notes have caught up ([settle]: the editor's wait). [next]:
     * what was typed for the one after it (Add and start another), which never came: kept.
     */
    internal suspend fun closed(settle: (suspend () -> Unit)?, added: Boolean = false, next: String = "") {
        settle?.invoke()
        if (added) added() else giveUp()
        // (Not over a whole task kept since: its add failed.)
        if (added && next.isNotBlank() && store.value.value == null) store.keep(KeptDraft(next, list = list), account)
    }

    /** Given up without being added: kept for the next new task (a restored one that was emptied is dropped). */
    internal fun giveUp() {
        if (ended) return
        ended = true
        val d = withPicks(written)
        // Kept, its files stay where they are for the next card, with what still comes for them.
        if (!d.hasContent) files?.letGo()
        if (d.hasContent || restored) store.keep(d, account) else if (saved) store.release(account)
    }

    /**
     * Added: the restored one is gone, and the file holds what's kept again. (Not one kept since:
     * its add may have failed by now, [com.ensydo.nativeapp.NotAdded].)
     */
    internal fun added() {
        if (ended) return
        ended = true
        if (restored && store.value.value === restoredFrom) store.forget(account) else if (saved || restored) store.release(account)
    }

    /** The restored one's chip: it's dropped, and this one starts empty. */
    internal fun startEmpty() {
        store.forget(account)
        restored = false
        ownStart = true
        restoredAs = null
        restoredPicks = null
        fields?.fill(null)
        files?.clear()
        picks?.restore("{}")
    }

    private fun withPicks(d: KeptDraft) = d.copy(picks = picks?.picks ?: "{}", list = list, files = files?.key, hasFiles = !files?.ids().isNullOrEmpty(), lasting = files?.lasting().orEmpty())
}

/**
 * The card's side of [kept]: restores the one kept into the card's [fields] once it's known and
 * nothing's written, follows what's written (saved after a pause in typing; the file is written
 * off the main thread), and keeps it when the card goes without having said how.
 */
// @feature:tasks.draft-kept
@Composable
internal fun KeptDraftEffects(kept: KeptDraftCard?, fields: KeptFields) {
    kept ?: return
    kept.fields = fields
    // Kept already, or read (or kept by another card) after this one opened: taken while nothing's written.
    LaunchedEffect(kept) {
        kept.storeValue.collect { k ->
            if (k != null && kept.restore()) {
                kept.settle()
                return@collect
            }
        }
    }
    // Every change, after a pause in typing.
    LaunchedEffect(kept) {
        snapshotFlow { fields.written() }.drop(1).collectLatest { w ->
            kept.changed(w)
            delay(KEPT_SAVE_AFTER_MS)
            kept.save()
        }
    }
    // Its picks, as the core answers them.
    LaunchedEffect(kept) {
        snapshotFlow { kept.picksNow }.drop(1).collectLatest { p ->
            kept.picked(p)
            delay(KEPT_SAVE_AFTER_MS)
            kept.save()
        }
    }
    // Its files, saved as they're picked and taken off.
    LaunchedEffect(kept) {
        var before = kept.files?.ids()
        kept.files?.changes?.collectLatest { ids ->
            kept.attached()
            if (ids == before) return@collectLatest
            before = ids
            delay(KEPT_SAVE_AFTER_MS)
            kept.save()
        }
    }
    // The app goes to the background: saved at once, it may be killed there before the pause is over.
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(kept, lifecycle) {
        val watch = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_STOP) kept.save() }
        lifecycle.addObserver(watch)
        onDispose { lifecycle.removeObserver(watch) }
    }
    // Gone without a close that said how (a screen change, the next card of Shift+Enter): given up.
    DisposableEffect(kept) { onDispose { kept.giveUp() } }
}
