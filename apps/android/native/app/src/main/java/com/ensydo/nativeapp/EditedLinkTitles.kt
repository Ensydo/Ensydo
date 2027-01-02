package com.ensydo.nativeapp

import com.ensydo.nativeapp.ui.ChecklistTap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Links typed or pasted into a task that's already there (its card's title, notes or checklist) get their
 * pages' titles, as the web's editor gives them (u16iJLeB, hkuvXXNi). Only links written here:
 * not in the text as this side knew it before ([edited]'s `was`, in any form: [mentioned]), and
 * only once the writing has paused for [pauseMs], so a link isn't read while it's still typed. [links] names the bare links (the core's
 * `linksToTitle`, off the main thread), [read] reads their pages ([LinkTitles.titles], which is
 * nothing while Titles for links is off), [send] has the core put them in (`add` `linkTitles`,
 * which changes only links still written as their address). Called on one thread (the main one).
 */
class EditedLinkTitles(
    private val scope: CoroutineScope,
    private val links: suspend (String) -> List<String>,
    private val read: suspend (List<String>) -> Map<String, String>,
    /** [line]: the checklist line they're for; null: the task's title and notes. */
    private val send: (id: String, titles: Map<String, String>, line: WrittenLine?) -> Unit,
    /** Notes as the editor writes them again (the core's parse and serialize); null when it can't. */
    private val rewrite: suspend (String) -> String? = { it },
    private val pauseMs: Long = PAUSE_MS,
) {
    /** A checklist line as it says now; [id] null: just added, its id isn't known here. */
    data class WrittenLine(val id: String?, val text: String)

    private class Field(var text: String) {
        /** Links added since the field was opened, not read yet. */
        val fresh = mutableSetOf<String>()
        var timer: Job? = null
    }

    /** By task and field ("title", "body", a checklist line's). */
    private val fields = HashMap<Pair<String, String>, Field>()

    /**
     * Links written into checklist lines here, by task: one that's edited while its title is on the way
     * was there bare before, and still is this side's.
     */
    private val mine = HashMap<String, MutableSet<String>>()

    /** A change to task [id]'s checklist: a line added or edited may have links to title. */
    fun tapped(id: String, tap: ChecklistTap) {
        when (tap) {
            is ChecklistTap.Add -> edited(id, "add:${tap.text}", tap.text, was = "", line = WrittenLine(null, tap.text))
            is ChecklistTap.AddBelow -> edited(id, "line:${tap.line}", tap.text, was = "", line = WrittenLine(tap.line, tap.text))
            is ChecklistTap.Edit -> edited(id, "line:${tap.line}", tap.text, tap.was, WrittenLine(tap.line, tap.text))
            else -> Unit
        }
    }

    /** Task [id]'s [field] was saved as [text]; it was [was] (null: not known, nothing in it counts as new). [line]: it's that line of its checklist. */
    fun edited(id: String, field: String, text: String, was: String?, line: WrittenLine? = null) {
        val key = id to field
        // No address in it, and none waiting: nothing to do. (One waiting goes on with this text,
        // so a link deleted before the pause isn't read.)
        if (!text.contains("http", ignoreCase = true) && key !in fields) return
        val f = fields.getOrPut(key) { Field(text) }
        f.text = text
        // What this save added: kept even if the writing goes on. (A link the core titled while
        // the editor still showed it bare, written back bare, counts again: its title comes from
        // [LinkTitles]' memory, without reading the page again.)
        scope.launch {
            // The old text as it was and as the editor would write it again (an address written
            // with entities or escapes comes out plain): a link in either, in any form, isn't new.
            val olds = when {
                was == null -> null
                field == "body" -> rewrite(was)?.let { listOf(was, it) }
                else -> listOf(was)
            }
            val now = links(text)
            f.fresh += if (olds == null) {
                emptyList()
            } else {
                val before = olds.flatMap { links(it) }.toSet()
                val own = if (line != null) mine.getOrPut(id) { mutableSetOf() } else mutableSetOf()
                // (Made bare again by hand: it's to stay so.)
                own -= now.filter { url -> url !in before && olds.any { mentioned(url, it) } }.toSet()
                now.filter { url -> if (url in before) url in own else olds.none { mentioned(url, it) } }
                    .also { own += it }
            }
        }
        f.timer?.cancel()
        f.timer = scope.launch {
            delay(pauseMs)
            val urls = links(f.text).filter { it in f.fresh }
            fields.remove(key)
            if (urls.isEmpty()) return@launch
            val titles = read(urls)
            if (titles.isNotEmpty()) send(id, titles, line)
        }
    }

    companion object {
        /** Whether [url] is in [text] anywhere: as a link, titled or in code. Such a link isn't new. */
        fun mentioned(url: String, text: String): Boolean = text.contains(url.trimEnd('/'), ignoreCase = true)

        /** How long the writing pauses before the links in it are read (ms). */
        const val PAUSE_MS = 2_000L
    }
}
