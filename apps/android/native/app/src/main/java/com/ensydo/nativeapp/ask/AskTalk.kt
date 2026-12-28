package com.ensydo.nativeapp.ask

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONArray
import org.json.JSONObject

/** What came of a question: on its way, asking first, the answer, or why there is none. */
sealed interface AskReply {
    data object Busy : AskReply

    @Immutable
    data class Asks(val consent: AskConsent) : AskReply

    @Immutable
    data class Answer(val answer: AskOutcome.Answer) : AskReply

    /** [failure] null: this device's store failed, nothing was sent. */
    @Immutable
    data class Failed(val failure: AskFailure?) : AskReply
}

/**
 * Changes to tasks as they're shown, before → after with a tick per field: an answer's, or what
 * undoing the last ones would do. Ticked at first as the core says; written only as ticked.
 */
@Stable
class AskChanges internal constructor(tasks: List<AskTaskChange>) {
    var tasks by mutableStateOf(tasks)
        internal set
    var writing by mutableStateOf(false)
        internal set

    /** Written: so many tasks. */
    var written by mutableStateOf<Int?>(null)
        internal set

    /** Not everything could be written. */
    var failed by mutableStateOf(false)
        internal set

    /** Something wasn't as shown any more: it's shown as it is now, unticked, and nothing was written. */
    var stale by mutableStateOf(false)
        internal set

    val open: Boolean get() = !writing && written == null

    /** How many tasks have something ticked. */
    val ticked: Int get() = tasks.count { t -> t.fields.any { it.on } }

    /** Whether there's anything to tick. */
    val any: Boolean get() = tasks.any { it.fields.isNotEmpty() }

    /** Field [field] of task [at] ticked or not. */
    fun pick(at: Int, field: Int) {
        if (!open) return
        tasks = tasks.mapIndexed { i, t ->
            if (i != at) t else t.copy(fields = t.fields.mapIndexed { j, f -> if (j == field) f.copy(on = !f.on) else f })
        }
    }

    /** [now], the tasks at [sent] as they are by now: their unticked fields stay as they were. */
    internal fun renew(sent: List<Int>, now: List<AskTaskChange>) {
        val by = sent.zip(now).toMap()
        tasks = tasks.mapIndexed { i, t ->
            val n = by[i] ?: return@mapIndexed t
            val fields = if (n.list == null) emptyList() else t.fields.mapNotNull { f -> if (f.on) n.fields.firstOrNull { it.after.id == f.after.id } else f }
            n.copy(fields = fields, left = n.left + t.left)
        }
        stale = true
    }
}

/** The last change, made [at] (ms), and what undoing it would put back. */
@Stable
class AskUndo internal constructor(val at: Long, val changes: AskChanges)

/** One question of the conversation, its reply, and the tasks made of it. */
@Stable
class AskExchange internal constructor(val question: String) {
    var reply by mutableStateOf<AskReply>(AskReply.Busy)
        internal set

    /** The suggested tasks ticked to be made, by their place in the answer. None is until the person ticks it. */
    var picked by mutableStateOf(emptySet<Int>())
        internal set

    /** Those made. */
    var made by mutableStateOf(emptySet<Int>())
        internal set
    var making by mutableStateOf(false)
        internal set

    /** Not all of the ticked ones could be written on this device. */
    var makeFailed by mutableStateOf(false)
        internal set

    /** The changes the answer proposes; null: none. */
    var changes by mutableStateOf<AskChanges?>(null)
        internal set

    /** A list was shared since the answer: its tasks say so now, unticked, and nothing was made. */
    var nowShared by mutableStateOf(false)
        internal set
}

/**
 * Ask's conversation (features `ask.ask`, `ask.make-tasks`, `ask.changes`; the web's `lib/ai/ask.svelte.ts`): the
 * core reads the tasks, asks the model and writes the tasks made; this holds the questions and
 * their answers while the app runs. Nothing of it is kept, or logged.
 */
@Stable
class AskTalk internal constructor(
    private val next: () -> Int,
    private val event: (String, JSONObject.() -> Unit) -> Boolean,
) {
    private val _exchanges = mutableStateListOf<AskExchange>()

    /** Oldest first. */
    val exchanges: List<AskExchange> get() = _exchanges

    /** The question being typed. */
    var draft by mutableStateOf("")

    /** The requests under way: number → its question's, and → the picked tasks being made. */
    private val questions = HashMap<Int, AskExchange>()
    private val makes = HashMap<Int, Pair<AskExchange, List<Int>>>()

    /** The changes being written, and the last one asked for. */
    private val writes = HashMap<Int, (AskOutcome?) -> Unit>()

    /** The last change, while it can be undone. */
    var last by mutableStateOf<AskUndo?>(null)
        private set

    /** What undoing it would do is shown. */
    var undoing by mutableStateOf(false)
        private set

    /** Undone: so many tasks. Said until the next change or question. */
    var undone by mutableStateOf<Int?>(null)
        private set

    /** A question is on its way, or asks first: one at a time. */
    val waiting: Boolean get() = _exchanges.any { it.reply is AskReply.Busy || it.reply is AskReply.Asks }

    fun send() {
        val question = draft.trim()
        if (question.isEmpty() || waiting) return
        val ex = AskExchange(question)
        if (!ask(ex)) return
        _exchanges += ex
        draft = ""
        undone = null
    }

    /** Send, on the question before the first request to a place: the yes is kept, then it's asked again. */
    fun agree(ex: AskExchange) {
        val consent = (ex.reply as? AskReply.Asks)?.consent ?: return
        event("agree") { yes(consent) }
        again(ex)
    }

    /** Try again, after a failure. */
    fun retry(ex: AskExchange) {
        if (ex.reply is AskReply.Failed && !waiting) again(ex)
    }

    /** Stop, or Cancel on the question before the first request: it's back in the field, unless another is typed there. */
    fun stop() {
        questions.keys.toList().forEach { call ->
            questions.remove(call)
            event("stop") { put("call", call) }
        }
        _exchanges.filter { it.reply is AskReply.Busy || it.reply is AskReply.Asks }.forEach(::takeBack)
    }

    /** A suggested task ticked or not. */
    fun pick(ex: AskExchange, at: Int) {
        if (ex.making || at in ex.made) return
        ex.picked = if (at in ex.picked) ex.picked - at else ex.picked + at
    }

    /** Makes the ticked tasks of [ex]'s answer: exactly those, as they were shown. */
    fun make(ex: AskExchange) {
        val answer = (ex.reply as? AskReply.Answer)?.answer ?: return
        val picked = answer.make.indices.filter { it in ex.picked }
        if (ex.making || picked.isEmpty()) return
        val call = next()
        makes[call] = ex to picked
        val tasks = JSONArray(picked.map { answer.make[it].json() })
        ex.makeFailed = false
        ex.nowShared = false
        ex.making = event("make") { put("call", call).put("tasks", tasks) }
        if (!ex.making) {
            makes.remove(call)
            ex.makeFailed = true
        }
    }

    // @feature:ask.changes
    /** Writes the ticked changes of [ex]'s answer: exactly those, as they were shown. */
    fun change(ex: AskExchange) {
        val changes = ex.changes ?: return
        undone = null
        write("change", changes) { loadLast() }
    }

    /** Asks whether there's a change to undo; it's shown as it would be put back now. */
    fun loadLast() {
        val call = next()
        writes[call] = { outcome ->
            // (Not while it's being undone: that ends by asking again.)
            if (outcome is AskOutcome.Last && last?.changes?.writing != true) {
                val now = AskChanges(outcome.tasks)
                // (Some of it couldn't be undone: still said beside what's left.)
                now.failed = undoing && last?.let { it.at == outcome.at && it.changes.failed } == true
                last = if (undoing || now.tasks.isNotEmpty()) AskUndo(outcome.at, now) else null
            }
        }
        if (!event("lastChange") { put("call", call) }) writes.remove(call)
    }

    /** "Undo last Ask change": what it would do shows, read again first. */
    fun startUndo() {
        if (last == null) return
        undoing = true
        undone = null
        loadLast()
    }

    fun cancelUndo() {
        if (last?.changes?.writing == true) return
        undoing = false
        loadLast()
    }

    /** Undoes the ticked fields of the last change. */
    fun undo() {
        val undo = last ?: return
        if (!undoing) return
        write("undoChange", undo.changes, { put("at", undo.at) }) { outcome ->
            when {
                // Another change was the last one by now, or it's too old.
                outcome == AskOutcome.Gone || outcome is AskOutcome.Undone && !undo.changes.failed -> {
                    undoing = false
                    undone = undo.changes.written
                    last = null
                    loadLast()
                }
                // (It can be undone again for what's left: shown as it is by now.)
                outcome is AskOutcome.Undone -> {
                    undo.changes.written = null
                    loadLast()
                }
            }
        }
    }

    /** Sends [name] with what's ticked of [changes]; [then] once the core has said how it went. */
    private fun write(name: String, changes: AskChanges, more: JSONObject.() -> Unit = {}, then: (AskOutcome?) -> Unit) {
        val sent = changes.tasks.indices.filter { i -> changes.tasks[i].fields.any { it.on } }
        if (!changes.open || sent.isEmpty()) return
        val call = next()
        val tasks = JSONArray(sent.map { changes.tasks[it].json() })
        changes.failed = false
        changes.stale = false
        changes.writing = true
        writes[call] = { outcome ->
            changes.writing = false
            when (outcome) {
                is AskOutcome.Changed -> changes.wrote(sent.size, outcome.left)
                is AskOutcome.Undone -> changes.wrote(sent.size, outcome.left)
                is AskOutcome.Stale -> changes.renew(sent, outcome.tasks)
                AskOutcome.Gone -> Unit
                else -> changes.failed = true
            }
            then(outcome)
        }
        if (!event(name) { put("call", call).put("tasks", tasks).more() }) writes.remove(call)?.invoke(null)
    }

    private fun AskChanges.wrote(count: Int, left: Int) {
        written = count
        failed = left > 0
    }

    /** Request [call] ended; false: it isn't of the conversation. */
    internal fun ended(call: Int, outcome: AskOutcome?): Boolean {
        writes.remove(call)?.let { then ->
            then(outcome)
            return true
        }
        questions.remove(call)?.let { ex ->
            when (outcome) {
                is AskOutcome.Answer -> {
                    ex.reply = AskReply.Answer(outcome)
                    ex.changes = if (outcome.change.isEmpty() && outcome.more == 0) null else AskChanges(outcome.change)
                }
                is AskOutcome.NeedsConsent -> ex.reply = AskReply.Asks(outcome.consent)
                is AskOutcome.Failed -> ex.reply = AskReply.Failed(outcome.failure)
                // No model any more: the sheet shows the way to one once the core has said so.
                AskOutcome.NoModel -> {
                    takeBack(ex)
                    event("open") {}
                }
                AskOutcome.Stopped -> takeBack(ex)
                else -> ex.reply = AskReply.Failed(null)
            }
            return true
        }
        val (ex, picked) = makes.remove(call) ?: return false
        val answer = (ex.reply as? AskReply.Answer)?.answer
        if (outcome is AskOutcome.NowShared && answer != null) {
            ex.making = false
            ex.nowShared = true
            val make = answer.make.map { t -> if (t.list?.id in outcome.lists) t.copy(list = t.list?.copy(shared = true)) else t }
            ex.reply = AskReply.Answer(answer.copy(make = make))
            ex.picked = ex.picked.filterTo(HashSet()) { make[it].list?.id !in outcome.lists }
            return true
        }
        // The first ones were made where writing one failed: those aren't made twice.
        val made = picked.take((outcome as? AskOutcome.Made)?.count ?: 0).toSet()
        ex.making = false
        ex.made += made
        ex.picked -= made
        ex.makeFailed = made.size < picked.size
        return true
    }

    /** The account's gone: so is all of it. */
    internal fun clear() {
        _exchanges.clear()
        questions.clear()
        makes.clear()
        writes.clear()
        last = null
        undoing = false
        undone = null
        draft = ""
    }

    private fun takeBack(ex: AskExchange) {
        _exchanges.remove(ex)
        if (draft.isBlank()) draft = ex.question
    }

    private fun again(ex: AskExchange) {
        ex.reply = if (ask(ex)) AskReply.Busy else AskReply.Failed(null)
    }

    private fun ask(ex: AskExchange): Boolean {
        val call = next()
        // (Read here: the event is made later, when another may have been answered.)
        val earlier = JSONArray(
            _exchanges.takeWhile { it !== ex }.mapNotNull { e ->
                val text = (e.reply as? AskReply.Answer)?.answer?.text?.ifBlank { null } ?: return@mapNotNull null
                JSONObject().put("question", e.question).put("answer", text)
            },
        )
        questions[call] = ex
        val sent = event("question") { put("call", call).put("question", ex.question).put("earlier", earlier) }
        if (!sent) questions.remove(call)
        return sent
    }
}
