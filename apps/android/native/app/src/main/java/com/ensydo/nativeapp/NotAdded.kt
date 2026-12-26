package com.ensydo.nativeapp

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.launch

/** The card a new task is added from: the key of its files ([DraftFiles]; null: it has none) and the list it was opened for. */
class NewCard(val files: String?, val list: String?)

/**
 * A new task's add on its way ([AddEnds]). Added, its card's files attach to it. Failed, what was
 * written is kept with its files for the next new task, wherever it's started ([KeptDrafts]; the
 * card has closed by then), and [tell] says so with its title (the web's NewTaskDraft `notSaved`).
 * Nothing is kept once another account is unlocked. Main thread.
 */
// @feature:tasks.draft-kept
internal class NotAdded(
    private val scope: CoroutineScope,
    private val ends: AddEnds,
    private val drafts: DraftFiles,
    private val kept: KeptDrafts,
    /** Who is unlocked now. */
    private val account: () -> String?,
    private val attach: (task: String, files: List<DraftFile>, now: Long) -> Unit,
    /** Files whose task wasn't added get one of their own. */
    private val rehome: (key: String, files: List<DraftFile>, now: Long) -> Unit,
    private val tell: (title: String) -> Unit,
) {
    /** Follows the add just sent, before it's counted ([AddEnds.sent]): its end is the next one. */
    fun watch(title: String, ignored: List<String>, draft: NewTaskDraft?, card: NewCard?, now: Long, keep: Boolean) {
        val key = card?.files
        val of = key?.let(DraftFiles::accountOf) ?: account()
        val turn = kept.account
        val id = scope.async(start = CoroutineStart.UNDISPATCHED) { ends.next()?.takeIf { account() == of } }
        val files = key?.let { drafts.close(it, DraftFiles.Closed.Adding(id)) }.orEmpty()
        if (!keep && files.isEmpty()) return
        scope.launch {
            val added = id.await()
            when {
                added != null -> if (files.isNotEmpty()) attach(added, files, now)
                !keep || account() != of || kept.account != turn -> if (key != null && files.isNotEmpty()) rehome(key, files, now)
                else -> {
                    val to = drafts.open(of.orEmpty(), files)
                    key?.let { drafts.keptAt(it, to) }
                    val d = KeptDraft(
                        title, ignored, draft?.body.orEmpty(), draft?.checklistMode == true, draft?.checklist.orEmpty(), draft?.picks ?: "{}", card?.list,
                        files = to, hasFiles = files.isNotEmpty(), lasting = files.filter { it.lasting },
                    )
                    kept.keep(d, turn)
                    tell(title.trim().ifEmpty { draft?.unnamed.orEmpty() })
                }
            }
        }
    }
}
