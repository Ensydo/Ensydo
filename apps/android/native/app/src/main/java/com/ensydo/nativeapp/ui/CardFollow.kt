package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.core.UndoToast
import com.ensydo.nativeapp.screens.CardModel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull

/**
 * The open card (its request's [nonce]) while its task goes to another list. A list has its own key,
 * so the task is written there as a new one and the old one goes: the card stays open, shows what it
 * showed, and goes on with the new task as soon as the core has named it (wM1LjWFu: a pick doesn't
 * close the menu).
 */
@Stable
internal class CardFollow(private val vm: AppViewModel, private val ui: Chrome, private val nonce: Long) {
    /** On its way: that the task it was has gone is no reason to close. */
    var moving by mutableStateOf(false)
        private set

    /** What it showed went while it moved: the card closes, unless the new one comes. */
    var lost by mutableStateOf(false)

    // It has moved: until the new task is read, what the card showed stays.
    private var moved by mutableStateOf(false)
    private val one = Mutex()

    // The model as it was read last: whether it's still in the trash.
    private var read by mutableStateOf<CardModel?>(null)

    /** The card's model, the last one there was while a moved task's is still to come. */
    @Composable
    fun held(card: CardModel?): CardModel? {
        val last = remember { arrayOfNulls<CardModel>(1) }
        if (card != null) last[0] = card
        SideEffect { read = card }
        return card ?: last[0].takeIf { moving || moved }
    }

    /** Takes the task to list [list], into [section] or none; one move after the other. */
    suspend fun move(list: String, section: String?) = one.withLock {
        val task = open()?.task ?: return@withLock
        if (task.listId == list) {
            vm.moveTask(task.id, list, section)
            return@withLock
        }
        moving = true
        val before = vm.undoToast.value?.undo ?: 0
        vm.moveTask(task.id, list, section)
        // The core's word on the move (its Undo) names the task it made, and whether the list is
        // a notebook as its screen reads it (the view type the user picked on any device first,
        // 6zRmgfRH), which made it a note.
        val toast = withTimeoutOrNull(WAIT_MS) {
            vm.undoToast.first { it != null && it.kind == "moved" && it.to == list && it.undo > before && it.task.isNotEmpty() }
        }
        goOn(task, toast)
        moving = false
    }

    /**
     * Takes the task out of the trash; one whose list [list] is deleted goes to the Inbox (Y4PC6e3H),
     * and the card with it, as when it's moved there.
     */
    // @feature:history.trash-note
    suspend fun restore(list: String?) = one.withLock {
        val task = open()?.task ?: return@withLock
        moving = true
        val before = vm.undoToast.value
        vm.restoreTask(task.id, list)
        // (Not by the number of its Undo: a list's toast may still be up, and lists count their own.)
        // Back in its own list nothing is said: the card reads that it's out of the trash.
        val toast = withTimeoutOrNull(WAIT_MS) {
            combine(vm.undoToast, snapshotFlow { read?.facts?.trashed == false }) { t, back ->
                t?.takeIf { it.kind == "restoredToInbox" && it.from == task.id && it != before && it.task.isNotEmpty() } to back
            }.first { (there, back) -> there != null || back }.first
        }
        goOn(task, toast)
        moving = false
    }

    /** The card goes on with the task [toast] names, which [task] is now; null: none came. */
    private fun goOn(task: TaskRow, toast: UndoToast?) {
        val id = toast?.task
        val now = open()
        if (id != null && now != null) {
            // @feature:comments.draft
            // A comment begun here is still being written.
            vm.commentDrafts.value[task.id]?.takeIf { it.isNotBlank() }?.let { draft ->
                vm.keepCommentDraft(id, draft, now = true)
                vm.keepCommentDraft(task.id, "", now = true)
            }
            // @feature:comments.add
            vm.commentFiles.moved(task.id, id)
            moved = true
            lost = false
            if (ui.cardTaskId == task.id) ui.cardTaskId = id
            ui.card = now.moved(task.copy(id = id, listId = toast.to, kind = if (toast.notebook) "note" else task.kind), now.origin)
        }
    }

    /**
     * The task [id], which the card showed, isn't there any more: whether the card closes for it. Not while
     * it moves ([lost] then), nor once the card has gone on with the new task: the old one's word can come
     * right after that, before the next frame shows the new one.
     */
    fun closesFor(id: String?): Boolean {
        if (moving) lost = true
        return !moving && open()?.task.let { it == null || it.id == id }
    }

    private fun open() = ui.card?.takeIf { it.nonce == nonce }
}

/** How long the core has to say where the task went; a card whose task is gone by then closes. */
private const val WAIT_MS = 5_000L
