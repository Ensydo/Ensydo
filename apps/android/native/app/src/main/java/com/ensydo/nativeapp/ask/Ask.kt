package com.ensydo.nativeapp.ask

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONArray
import org.json.JSONObject

/** Suggest steps under one task: on its way, asking first, the steps, or why there are none. */
sealed interface StepDraft {
    data object Busy : StepDraft

    @Immutable
    data class Asks(val consent: AskConsent) : StepDraft

    @Immutable
    data class Steps(val steps: List<String>) : StepDraft

    /** [failure] null: this device's store failed, nothing was sent. */
    @Immutable
    data class Failed(val failure: AskFailure?) : StepDraft
}

/** What the model's settings say under their buttons. */
sealed interface AskStatus {
    data object Busy : AskStatus

    @Immutable
    data class Saved(val name: String) : AskStatus

    /** The list came back empty. */
    data object NoModels : AskStatus

    @Immutable
    data class Wrong(val problem: AskProblem) : AskStatus

    /** [failure] null: this device's store failed. */
    @Immutable
    data class Failed(val failure: AskFailure?) : AskStatus
}

/** The model's settings as they're being filled in. */
class AskForm internal constructor() {
    var provider by mutableStateOf<AskProvider?>(null)
        private set
    var base by mutableStateOf("")
        internal set
    var model by mutableStateOf("")

    /** Typed, not saved yet: never in the saved instance state, a log or an error. */
    var key by mutableStateOf("")

    internal fun fill(provider: AskProvider?, saved: AskChoice?) {
        this.provider = provider
        base = saved?.base ?: provider?.base.orEmpty()
        model = saved?.model ?: provider?.model.orEmpty()
        key = ""
    }
}

/** The yes to [consent], as the core's `agree` takes it. */
internal fun JSONObject.yes(consent: AskConsent) {
    put("provider", consent.provider.id).put("base", consent.base).put("shared", JSONArray(consent.shared.map { it.id }))
}

/**
 * Ask's model and Suggest steps (features `ask.model-settings`, `tasks.suggest-steps`; plan RDDu4kBq),
 * and the conversation ([talk]): the
 * core's `ask` feature decides whether anything may go out, sends it to the model the person
 * picked and keeps "What was sent"; this holds what the screens show and passes taps on.
 *
 * Steps are drafts: a task gets none until the person keeps them. Everything here is gone with the
 * account ([detach]). What's typed or sent, keys above all, is never logged.
 */
object Ask {
    /** The model picked; null until the core has said. */
    var setup by mutableStateOf<AskSetup?>(null)
        private set

    /** What's picked and typed in the settings, saved or not: here, so a row scrolled away loses nothing. */
    val form = AskForm()

    /** The models the picked place offered, for the settings' list. */
    var models by mutableStateOf<List<String>>(emptyList())
        private set

    var status by mutableStateOf<AskStatus?>(null)
        private set

    /** "What was sent", newest first; null until asked for. */
    var sent by mutableStateOf<List<AskEntry>?>(null)
        private set

    /** "What was sent" couldn't be read: nothing goes out until it can be, or is cleared. */
    var sentFailed by mutableStateOf(false)
        private set

    /** The entry opened, and its text (null: on its way, empty: it's gone). */
    var opened by mutableStateOf<Pair<AskEntry, String?>?>(null)
        private set

    /** Steps were asked for with no model picked: the sheet that says so shows. */
    var needsSetup by mutableStateOf(false)

    private val _drafts = mutableStateMapOf<String, StepDraft>()

    /** Suggest steps, by task. */
    val drafts: Map<String, StepDraft> get() = _drafts

    private var sink: ((() -> JSONObject) -> Boolean)? = null

    /** The requests under way: number → the task it suggests for, null for the settings' list. */
    private val calls = HashMap<Int, String?>()
    private var last = 0

    /** The questions asked in Ask's sheet. */
    val talk = AskTalk({ ++last }) { name, more -> event(name, more) }

    /** The place just saved, by name; blank while Remove is under way. */
    private var saving: String? = null

    /** The core's [send] while one is open. */
    fun attach(send: (() -> JSONObject) -> Boolean) {
        sink = send
        event("open")
    }

    /** The core closed (a log-out, another profile): nothing of the account stays. */
    fun detach() {
        sink = null
        setup = null
        sent = null
        sentFailed = false
        opened = null
        needsSetup = false
        _drafts.clear()
        calls.clear()
        talk.clear()
        saving = null
        clearForm()
        form.fill(null, null)
    }

    // Suggest steps

    /** Suggests steps for [task]: at most one request a task at a time. */
    fun suggest(task: String) {
        if (task in calls.values) return
        val call = begin(task)
        if (event("steps") { put("call", call).put("task", task) }) _drafts[task] = StepDraft.Busy else calls.remove(call)
    }

    /** Send, on the question before the first request to a place: the yes is kept, then it's asked again. */
    fun agree(task: String) {
        val consent = (_drafts[task] as? StepDraft.Asks)?.consent ?: return
        event("agree") { yes(consent) }
        suggest(task)
    }

    /** Step [at] of [task], or all of them, leave the draft; those are handed back, to be added. */
    fun keep(task: String, at: Int? = null): List<String> {
        val steps = (_drafts[task] as? StepDraft.Steps)?.steps ?: return emptyList()
        val kept = if (at == null) steps else listOfNotNull(steps.getOrNull(at))
        drop(task, at)
        return kept
    }

    /** Leaves out step [at] of [task]; all (and what's under way) without one. */
    fun drop(task: String, at: Int? = null) {
        val left = if (at == null) emptyList() else (_drafts[task] as? StepDraft.Steps)?.steps.orEmpty().filterIndexed { i, _ -> i != at }
        if (left.isNotEmpty()) {
            _drafts[task] = StepDraft.Steps(left)
            return
        }
        _drafts.remove(task)
        calls.entries.filter { it.value == task }.map { it.key }.forEach(::stop)
    }

    // The settings

    /** Another place: its own address and suggested model, or what's saved for it. Null: none. */
    fun pick(provider: AskProvider?) {
        clearForm()
        form.fill(provider, setup?.choice?.takeIf { it.provider == provider })
    }

    /** Another address is another place: the list and the words were the last one's. */
    fun address(typed: String) {
        if (typed.trim() != form.base.trim()) clearForm()
        form.base = typed
    }

    /** A key is kept for exactly the place in the form. */
    val keyKept: Boolean
        get() = setup?.let { it.key && it.choice?.provider == form.provider && it.choice?.base == form.base.trim() } == true

    /** Asks the place in the form for its models: no task goes along. */
    fun loadModels() {
        val provider = form.provider ?: return
        clearForm()
        // Read here, at the tap: the event is made later, when the form may be another place's.
        val base = form.base.trim()
        val key = form.key
        val call = begin(null)
        if (event("models") { put("call", call).put("provider", provider.id).put("base", base).put("key", keyInput(key)) }) {
            status = AskStatus.Busy
        } else {
            calls.remove(call)
        }
    }

    fun save() {
        val provider = form.provider ?: return
        val base = form.base.trim()
        val model = form.model.trim()
        val key = form.key
        saving = provider.label
        event("choose") {
            put("choice", JSONObject().put("provider", provider.id).put("base", base).put("model", model))
                .put("key", keyInput(key))
        }
    }

    /** The settings were left: what was typed there and not saved, a key above all, is forgotten. */
    fun leaveSettings() {
        clearForm()
        form.fill(setup?.choice?.provider, setup?.choice)
    }

    /** No model any more, and every key and every yes kept here forgotten. */
    fun remove() {
        clearForm()
        saving = ""
        event("remove")
    }

    private fun clearForm() {
        calls.entries.filter { it.value == null }.map { it.key }.forEach(::stop)
        models = emptyList()
        status = null
    }

    fun loadSent() {
        event("sent")
    }

    fun clearSent() {
        opened = null
        event("clearSent")
    }

    fun open(entry: AskEntry) {
        opened = entry to null
        event("sentRequest") { put("slot", entry.slot).put("at", entry.at) }
    }

    fun closeSent() {
        opened = null
    }

    // The core

    fun note(note: AskNote) {
        when (note) {
            is AskNote.Setup -> {
                // (One that failed says nothing about what's set up.)
                val first = setup == null
                val said = !note.failed && note.problem == null
                if (said) setup = note.setup
                val name = saving
                saving = null
                // (Not after a yes to a request: what's being typed stays.)
                if (said && (first || name != null)) form.fill(note.setup.choice?.provider, note.setup.choice)
                when {
                    note.problem != null -> status = AskStatus.Wrong(note.problem)
                    name == null -> Unit
                    note.failed -> status = AskStatus.Failed(null)
                    name.isNotEmpty() -> status = AskStatus.Saved(name)
                }
            }
            is AskNote.Ended -> if (!talk.ended(note.call, note.outcome) && note.call in calls) {
                val task = calls.remove(note.call)
                if (task == null) listed(note.outcome) else suggested(task, note.outcome)
            }
            is AskNote.Sent -> {
                sentFailed = note.failed
                if (!note.failed) sent = note.entries
            }
            is AskNote.Request -> opened?.let { (entry, _) ->
                if (entry.slot == note.slot && entry.at == note.at) opened = entry to note.text.orEmpty()
            }
        }
    }

    private fun suggested(task: String, outcome: AskOutcome?) {
        when (outcome) {
            is AskOutcome.Steps -> _drafts[task] = StepDraft.Steps(outcome.steps)
            is AskOutcome.NeedsConsent -> _drafts[task] = StepDraft.Asks(outcome.consent)
            is AskOutcome.Failed -> _drafts[task] = StepDraft.Failed(outcome.failure)
            AskOutcome.NoModel -> {
                _drafts.remove(task)
                needsSetup = true
            }
            AskOutcome.Stopped, AskOutcome.Gone -> _drafts.remove(task)
            else -> _drafts[task] = StepDraft.Failed(null)
        }
    }

    private fun listed(outcome: AskOutcome?) {
        status = when (outcome) {
            is AskOutcome.Models -> {
                models = outcome.models
                if (outcome.models.isNotEmpty() && form.model !in outcome.models) form.model = outcome.models.first()
                if (outcome.models.isEmpty()) AskStatus.NoModels else null
            }
            is AskOutcome.Setup -> AskStatus.Wrong(outcome.problem)
            is AskOutcome.Failed -> AskStatus.Failed(outcome.failure)
            AskOutcome.Stopped -> null
            else -> AskStatus.Failed(null)
        }
    }

    private fun begin(task: String?): Int = (++last).also { calls[it] = task }

    private fun stop(call: Int) {
        calls.remove(call)
        event("stop") { put("call", call) }
    }

    private fun keyInput(typed: String): JSONObject =
        if (typed.isBlank()) JSONObject().put("kind", "kept") else JSONObject().put("kind", "typed").put("value", typed.trim())

    private fun event(name: String, more: JSONObject.() -> Unit = {}): Boolean {
        val at = System.currentTimeMillis()
        return sink?.invoke { JSONObject().put("feature", "ask").put("event", name).put("now", at).apply(more) } ?: false
    }
}
