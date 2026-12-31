package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Route
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.time.LocalDate
import java.util.Locale

/**
 * Whether [shown] is a notebook (a list whose look is the Notebook preset) or the Notes view (the
 * web's `bookLayout`): + makes a note at once there, no card to write it in first ([newNote]).
 */
// @feature:notes.notebook
internal fun bookLayout(shown: Route?, ui: Chrome): Boolean {
    if (shown == Route.View(Route.ViewKind.Notes)) return true
    val list = ui.listShown?.takeIf { it.notebook && !it.lookOnly } ?: return false
    return (shown is Route.List && shown.id == list.id) || (shown == Route.Inbox && list.inbox)
}

/** A new note's title, "New note" and today's date (the web's `${m.new_note()} ${formatDate(now())}`). */
internal fun newNoteTitle(word: String, dateFormat: String, locale: Locale, today: LocalDate = LocalDate.now()): String =
    "$word ${numericDate(today, dateFormat, locale)}"

/**
 * + in a notebook or the Notes view (S0eHUMHo): the note is made at once as [title] where the
 * screen adds ([AppViewModel.addedFrom]), then opened with its title selected, so typing replaces
 * it. Nothing opens when it wasn't sent, failed or took too long ([ADD_AGAIN_WAIT_MS]).
 */
// @feature:notes.notebook
internal fun AppViewModel.newNote(ui: Chrome, scope: CoroutineScope, title: String, listId: String?) {
    scope.launch {
        // Listened for before it's sent, so its end can't be missed (as nextCard).
        val added = async(start = CoroutineStart.UNDISPATCHED) { addEnds.next() }
        // (Its title is the app's own: nothing written to keep.)
        if (!addTask(title, note = true, keep = false)) {
            added.cancel()
            return@launch
        }
        val id = withTimeoutOrNull(ADD_AGAIN_WAIT_MS) { added.await() }
        added.cancel()
        if (id != null) ui.card = newNoteCard(id, title, listId)
    }
}

/** The card of a note just made: a note's from the first frame (no check box, no Convert to note), its title selected. */
internal fun newNoteCard(id: String, title: String, listId: String?): CardRequest =
    CardRequest(TaskRow(id, title, false, listId, kind = "note"), CardOrigin.None, note = true, selectTitle = true)
