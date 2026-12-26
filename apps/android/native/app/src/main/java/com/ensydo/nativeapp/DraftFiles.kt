package com.ensydo.nativeapp

import android.net.Uri
import androidx.compose.runtime.Immutable
import java.util.UUID
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.getAndUpdate
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update

/**
 * A file picked on a new task's card, attached once the task is added. [path]: a photo or scan
 * the app took itself ([com.ensydo.nativeapp.core.TakenFiles]), the only copy until its upload succeeds.
 * [lasting]: a picked one this app may still read after a new start, so it's kept with its draft.
 */
@Immutable
data class DraftFile(val id: String, val uri: Uri, val name: String, val size: Long, val type: String, val path: String? = null, val lasting: Boolean = false) {
    // A file's name is content: never in a log.
    override fun toString() = "DraftFile($id)"
}

/**
 * The files on new tasks' cards before they're added (the web's NewTaskDraft `files`). A card
 * [open]s a key, which stands where a task's id does for the camera, the scanner and the pickers
 * ([AttachActions]); its files come here until the task is added or the card goes ([close]). The
 * key names the account it's for and stays on disk with a taken photo, so a photo found again
 * after a new start never goes to another account. In the app's view model: a picker's result may
 * come while the card isn't on screen, or after it closed ([closed]). Any thread.
 */
// @feature:tasks.add-card-picks
class DraftFiles {
    /** How a card closed, for a file that comes after it did. */
    sealed interface Closed {
        /** Its task is being added: [task] gets its id, or null when it wasn't added. */
        class Adding(val task: Deferred<String?>) : Closed

        /** Thrown away, with what was on it. */
        data object ThrownAway : Closed

        /** Gone without either, with nothing kept of it. */
        data object Gone : Closed

        /** Given up and kept: its files went to the next card, [to]. */
        class Moved(val to: String) : Closed
    }

    private class Cards(val open: Map<String, List<DraftFile>> = emptyMap(), val closed: Map<String, Closed> = emptyMap())

    private val held = MutableStateFlow(Cards())

    /** A new card's key, for the account [account]; with [files] on it (a kept draft's, read after a new start). */
    fun open(account: String, files: List<DraftFile> = emptyList()): String =
        "$KEY$account:${UUID.randomUUID()}".also { key -> held.update { Cards(it.open + (key to files), it.closed) } }

    /** This run made the card of [key]: whoever closed it sees to its files. */
    fun knows(key: String) = held.value.let { key in it.open || key in it.closed }

    /** How the card of [key] closed; null while it's open, or when an earlier run made it. */
    fun closed(key: String): Closed? = held.value.closed[key]

    /** The files on the card of [key], in the order picked. */
    fun of(key: String): Flow<List<DraftFile>> = held.map { it.open[key].orEmpty() }.distinctUntilChanged()

    /** [files] go on the card of [key]; false when it's no longer open ([closed] says why). */
    fun add(key: String, files: List<DraftFile>): Boolean =
        key in held.getAndUpdate { all -> all.open[key]?.let { Cards(all.open + (key to it + files), all.closed) } ?: all }.open

    /** File [id] taken off the card of [key] (its ✕); null when it isn't there. */
    fun remove(key: String, id: String): DraftFile? =
        held.getAndUpdate { all -> all.open[key]?.let { list -> Cards(all.open + (key to list.filterNot { it.id == id }), all.closed) } ?: all }
            .open[key]?.firstOrNull { it.id == id }

    // @feature:attachments.edit-picture
    /** File [id] on the card of [key] gives its place to [now] (an edited picture, or its original back): the one it was; null when it isn't there. */
    fun replace(key: String, id: String, now: DraftFile): DraftFile? =
        held.getAndUpdate { all ->
            all.open[key]?.takeIf { list -> list.any { it.id == id } }?.let { list -> Cards(all.open + (key to list.map { if (it.id == id) now else it }), all.closed) } ?: all
        }.open[key]?.firstOrNull { it.id == id }

    /** The card of [key] closes as [how]: its files, for the one who closes it first (nothing for any other, whose [how] doesn't count). */
    fun close(key: String, how: Closed): List<DraftFile> =
        held.getAndUpdate { all -> if (key in all.open) Cards(all.open - key, all.closed + (key to how)) else all }.open[key].orEmpty()

    /** File [id] on the card of [key] now; null when it isn't there. */
    fun file(key: String, id: String): DraftFile? = held.value.open[key]?.firstOrNull { it.id == id }

    /** The ids of the files on the card of [key] now. */
    fun ids(key: String): List<String> = held.value.open[key].orEmpty().map { it.id }

    /** Those on the card of [key] now that can still be read after a new start. */
    fun lasting(key: String): List<DraftFile> = held.value.open[key].orEmpty().filter { it.lasting }

    /** The files of the card of [from], given up and kept, go on the new card of [to], as does what still comes for them ([Closed.Moved]). */
    fun move(from: String, to: String) = held.update { all ->
        val files = all.open[from]
        val there = all.open[to]
        if (files == null || there == null || from == to) all else Cards(all.open - from + (to to there + files), all.closed + (from to Closed.Moved(to)))
    }

    /** The card of [key] closed for an add that failed: what still comes for it goes to [to], where it's kept. */
    fun keptAt(key: String, to: String) = held.update { all -> if (all.closed[key] is Closed.Adding) Cards(all.open, all.closed + (key to Closed.Moved(to))) else all }

    /** The account can't be opened any more: every card's files are let go, a photo stays on disk under its key. */
    fun letGo() = held.update { all -> Cards(closed = all.closed + all.open.keys.associateWith { Closed.Gone }) }

    /** Signed out: none any more; what still comes for them is thrown away. */
    fun forget() = held.update { all -> Cards(closed = (all.open.keys + all.closed.keys).associateWith { Closed.ThrownAway }) }

    companion object {
        private const val KEY = "new:"

        /** Whether [item] is a new task's card's key, not a task's or comment's id. */
        fun isKey(item: String) = item.startsWith(KEY)

        /** The account [key] was opened for. */
        fun accountOf(key: String) = key.removePrefix(KEY).substringBeforeLast(':')
    }
}

/** The files on one new task's card (its [key]), as what's kept of it sees them (ui/KeptDraftCard.kt). */
// @feature:tasks.draft-kept
class CardFiles(val key: String, private val drafts: DraftFiles, private val attachments: AttachActions, private val now: () -> Long = System::currentTimeMillis) {
    /** The files' ids, as they change. */
    val changes: Flow<List<String>> = drafts.of(key).map { all -> all.map { it.id } }

    /** The files' ids now. */
    fun ids(): List<String> = drafts.ids(key)

    /** Those of them the kept draft is written with. */
    fun lasting(): List<DraftFile> = drafts.lasting(key)

    /** Takes the files of the kept draft whose card was [from]. */
    fun take(from: String) = drafts.move(from, key)

    /** Starts empty: its files go, as each one's ✕ does. */
    fun clear() = ids().forEach { attachments.unstage(key, it) }

    /** Nothing's kept of its card: a file still on its way gets a task of its own. */
    fun letGo() = attachments.letGo(key, now())
}
