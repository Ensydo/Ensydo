package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.AddFrom
import com.ensydo.nativeapp.DraftFile
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.CardModel
import com.ensydo.nativeapp.ui.dates.WhenEdit
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/**
 * What's picked by hand on a new task's card before it's added (the web's NewTaskDraft `draft`):
 * its dates, tags, priority and assignee. The core keeps the picks and works out their card
 * (crates/ensydo-core/src/screens/draft_card.rs); this only hands taps over, in order, off the
 * main thread, and keeps the answer for the card's chips and pickers. ✓ hands [picks] to the add
 * ([com.ensydo.nativeapp.NewTaskDraft]'s `picks`).
 */
@Stable
class DraftPicks(
    private val screens: ScreenSource,
    /** The list it goes to (its people for the assignee). */
    private val list: String?,
    /** The screen it's added from, as the add gets it (the core's `AddedFrom`). */
    private val from: AddFrom,
    scope: CoroutineScope,
    private val now: () -> Long = System::currentTimeMillis,
    /** A new note's card: its title is read as a note's. */
    note: Boolean = false,
) {
    /** The picks as the core keeps them (its JSON, not read here). */
    var picks: String by mutableStateOf("{}")
        private set

    /** Their card: the chips' facts and the When picker's model; null until the core has answered. */
    var card: CardModel? by mutableStateOf(null)
        private set

    /** The list a `~list` in the title sends it to, where that isn't [list] (the core's `goes`); null: [list]. */
    // @feature:tasks.quick-add-parsing
    var goes: String? by mutableStateOf(null)
        private set

    /**
     * It's a note (the core's `note`): it started as one, or the title sent it into a notebook;
     * once one, it stays one (`NewTaskDraft.svelte`'s `kind`), its title read as a note's.
     */
    // @feature:tasks.quick-add-parsing
    var note: Boolean by mutableStateOf(note)
        private set

    /** A date is picked by hand: the title's date words stay its words (the core's `picked`). */
    // @feature:tasks.quick-add-parsing
    var dated: Boolean by mutableStateOf(false)
        private set

    private sealed interface Step {
        /** A tap (none: the card again, for a new title). */
        class Tap(val edit: JSONObject?) : Step

        /** Everything before it is answered. */
        class Settle(val done: CompletableDeferred<String>) : Step

        /** Picks to start from instead (a kept draft's, or none): the card again from them. */
        class Restore(val picks: String) : Step
    }

    // One at a time, in the order tapped: each starts from the last answer's picks.
    private val steps = Channel<Step>(Channel.UNLIMITED)

    @Volatile private var title = ""
    @Volatile private var ignored: List<String> = emptyList()
    @Volatile private var files: List<DraftFile> = emptyList()

    init {
        scope.launch {
            for (step in steps) {
                when (step) {
                    is Step.Tap -> apply(step.edit)
                    is Step.Settle -> step.done.complete(picks)
                    is Step.Restore -> {
                        picks = step.picks
                        apply(null)
                    }
                }
            }
        }
        steps.trySend(Step.Tap(null))
    }

    /** The title as typed, and the marks kept as words: what it gives shows where nothing's picked. */
    fun retitle(text: String, kept: List<String>) {
        if (text == title && kept == ignored) return
        title = text
        ignored = kept
        steps.trySend(Step.Tap(null))
    }

    /** The files on the card, in the order picked: its rows ([card]'s attachments) are the core's. */
    // @feature:tasks.add-card-picks
    fun files(picked: List<DraftFile>) {
        if (picked == files) return
        files = picked
        steps.trySend(Step.Tap(null))
    }

    /** A tap in the When picker. */
    fun editWhen(edit: WhenEdit) = tap(JSONObject().put("pick", "when").also(edit::into))

    /** A tag added or taken away in the tag sheet. */
    fun tag(tag: String, add: Boolean) = tap(JSONObject().put("pick", "tag").put("tag", tag).put("add", add))

    /** A priority, 0 (none) to 3 (high). */
    fun priority(priority: Int) = tap(JSONObject().put("pick", "priority").put("priority", priority))

    /** Someone to do it; null: nobody. */
    fun assign(userId: String?) = tap(JSONObject().put("pick", "assignee").put("assignee", userId ?: JSONObject.NULL))

    /** The picks once every tap so far is answered (✓ right after a tap keeps it); "{}" once [close]d with none. */
    suspend fun settled(): String {
        val done = CompletableDeferred<String>()
        if (steps.trySend(Step.Settle(done)).isFailure) return picks
        return done.await()
    }

    /**
     * Starts again from [picks] (the core's JSON as [settled] gave it: a kept draft's, or "{}" for
     * none), after the taps before it.
     */
    // @feature:tasks.draft-kept
    fun restore(picks: String) {
        steps.trySend(Step.Restore(picks))
    }

    /** The card has gone: what's queued is still answered, then nothing more. */
    fun close() {
        steps.close()
    }

    private fun tap(edit: JSONObject) {
        steps.trySend(Step.Tap(edit))
    }

    private suspend fun apply(edit: JSONObject?) {
        val given = picks
        val at = now()
        val text = title
        val kept = ignored
        val asNote = note
        val held = files
        val out = withContext(Dispatchers.Default) {
            val input = JSONObject()
                .put("picks", JSONObject(given))
                .put("title", JSONObject().put("input", JSONObject().put("text", text).put("ignored", JSONArray(kept)).put("now", at).put("note", asNote)).put("from", from.json()))
                .put("list", list ?: JSONObject.NULL)
                .put("now", at)
                .put("files", JSONArray().apply { held.forEach { put(JSONObject().put("id", it.id).put("name", it.name).put("type", it.type).put("size", it.size)) } })
                .apply { if (edit != null) put("edit", edit) }
                .toString()
            screens.draftCard(input)?.let { json ->
                val o = JSONObject(json)
                Answer(o.getJSONObject("picks").toString(), CardModel.parse(o.getJSONObject("card")), o.optString("goes").takeIf { !o.isNull("goes") && it.isNotEmpty() }, o.optBoolean("note"), o.optBoolean("picked"))
            }
        } ?: return
        picks = out.picks
        card = out.card
        goes = out.goes
        dated = out.dated
        if (out.note) note = true
    }
}

private class Answer(val picks: String, val card: CardModel, val goes: String?, val note: Boolean, val dated: Boolean)
