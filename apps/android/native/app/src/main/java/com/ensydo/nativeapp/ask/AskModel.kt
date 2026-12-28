package com.ensydo.nativeapp.ask

import androidx.compose.runtime.Immutable
import java.net.URI
import org.json.JSONArray
import org.json.JSONObject

/** Where Ask's model can run (the web's `lib/ai/providers.ts`; the core's `Provider` has the same [id]s). Never on an Ensydo server. */
enum class AskProvider(
    val id: String,
    /** Shown as it is: a product's name isn't translated (Other's is, on its row). */
    val label: String,
    /** Its API; a home computer's and Other's can be changed ([editable]). */
    val base: String,
    /** Suggested while its list isn't loaded. */
    val model: String = "",
    val needsKey: Boolean = false,
    val editable: Boolean = false,
    /** Where to get a key. */
    val keysUrl: String? = null,
) {
    Anthropic("anthropic", "Anthropic", "https://api.anthropic.com", "claude-opus-5-5", needsKey = true, keysUrl = "https://console.anthropic.com/settings/keys"),
    OpenAi("openai", "OpenAI", "https://api.openai.com/v1", needsKey = true, keysUrl = "https://platform.openai.com/api-keys"),
    Mistral("mistral", "Mistral", "https://api.mistral.ai/v1", "mistral-large-latest", needsKey = true, keysUrl = "https://console.mistral.ai/api-keys"),
    Ollama("ollama", "Ollama", "http://localhost:11434/v1", editable = true),
    LmStudio("lmstudio", "LM Studio", "http://localhost:1234/v1", editable = true),
    Other("other", "Other", "", editable = true),
    ;

    companion object {
        fun of(id: String): AskProvider? = entries.firstOrNull { it.id == id }
    }
}

/** The model picked (the core's `Choice`). */
@Immutable
data class AskChoice(val provider: AskProvider, val base: String, val model: String) {
    val host: String get() = hostOf(base)
}

/** What's set up on this device: [choice] (null: nothing), and whether a [key] is kept for its place. */
@Immutable
data class AskSetup(val choice: AskChoice?, val key: Boolean)

/** Why a model wasn't saved, or its list not asked for (the core's `Problem`). */
enum class AskProblem(val id: String) {
    Address("address"),
    Model("model"),
    Key("key"),
}

/** Why a request failed (the core's `FailureKind`), with the server's own words when it had any. */
@Immutable
data class AskFailure(val kind: String, val message: String?)

/** A list shared with others whose tasks go along. */
@Immutable
data class AskShared(val id: String, val name: String)

/** The place a person is asked about before the first request to it; [home]: their own server on `this` device, the `network` or `elsewhere`, or null for someone else's. */
@Immutable
data class AskConsent(val provider: AskProvider, val base: String, val host: String, val home: String?, val shared: List<AskShared>)

/** A list a suggested task goes into (the core's `InList`); [shared]: others see what's in it. */
@Immutable
data class AskInList(val id: String, val name: String, val shared: Boolean) {
    fun json(): JSONObject = JSONObject().put("id", id).put("name", name).put("shared", shared)
}

/** A task the answer is about (the core's `AboutTask`). */
@Immutable
data class AskAbout(val id: String, val title: String, val list: String)

/** A task the model suggests making (the core's `MadeTask`); no [list]: the Inbox. [date]: `YYYY-MM-DD`. */
@Immutable
data class AskMade(val title: String, val list: AskInList?, val date: String?, val note: String?) {
    fun json(): JSONObject = JSONObject()
        .put("title", title)
        .put("list", list?.json() ?: JSONObject.NULL)
        .put("date", date ?: JSONObject.NULL)
        .put("note", note ?: JSONObject.NULL)
}

/** A date, maybe with a time (the core's `Due`): `YYYY-MM-DD`, `HH:MM`. */
@Immutable
data class AskDue(val date: String, val time: String?)

/** A field of a task with what it holds (the core's `Held`); [id] as the core names the field. */
@Immutable
sealed class AskHeld(val id: String) {
    data class Title(val title: String) : AskHeld("title")

    data class Done(val done: Boolean) : AskHeld("done")

    data class Start(val due: AskDue?) : AskHeld("start")

    data class Deadline(val due: AskDue?) : AskHeld("deadline")

    data class Priority(val priority: Int) : AskHeld("priority")

    data class Tags(val tags: List<String>) : AskHeld("tags")

    data class InList(val list: AskInList) : AskHeld("list")

    fun json(): JSONObject = JSONObject().put("field", id).put(
        "value",
        when (this) {
            is Title -> title
            is Done -> done
            is Start -> due.json()
            is Deadline -> due.json()
            is Priority -> priority
            is Tags -> JSONArray(tags)
            is InList -> list.json()
        },
    )

    private fun AskDue?.json(): Any = this?.let { JSONObject().put("date", it.date).put("time", it.time ?: JSONObject.NULL) } ?: JSONObject.NULL
}

/** One field, [before] → [after] (the core's `FieldChange`), ticked or not ([on]); [why]: what's special about it, with [along] subtasks going along in a move. */
@Immutable
data class AskFieldChange(val before: AskHeld, val after: AskHeld, val on: Boolean, val why: String?, val along: Int) {
    fun json(): JSONObject = JSONObject()
        .put("before", before.json()).put("after", after.json()).put("on", on).put("why", why ?: JSONObject.NULL).put("along", along)
}

/** A field the model asked for that isn't offered, and why (the core's `Left`). */
@Immutable
data class AskLeft(val field: String, val why: String)

/** A task with what would change (the core's `TaskChange`), the [list] it's in (null: it's gone) and the others who see it. */
@Immutable
data class AskTaskChange(val id: String, val title: String, val list: AskInList?, val people: List<String>, val fields: List<AskFieldChange>, val left: List<AskLeft>) {
    /** With only what's ticked, as the core writes it. */
    fun json(): JSONObject = JSONObject()
        .put("id", id).put("title", title).put("list", list?.json() ?: JSONObject.NULL).put("people", JSONArray(people))
        .put("fields", JSONArray(fields.filter { it.on }.map { it.json() }))
}

/** How a request ended (the core's `Outcome`). */
sealed interface AskOutcome {
    @Immutable
    data class Models(val models: List<String>) : AskOutcome

    @Immutable
    data class Steps(val steps: List<String>) : AskOutcome

    /** The answer in plain text, the tasks it's about, those to [make] and the ones to [change], once picked, and how many [more] it wanted to change. */
    @Immutable
    data class Answer(val text: String, val tasks: List<AskAbout>, val make: List<AskMade>, val change: List<AskTaskChange>, val more: Int) : AskOutcome

    /** The ticked changes are written, but for [left] moves. */
    @Immutable
    data class Changed(val left: Int) : AskOutcome

    /** Nothing was written: these [tasks] aren't as they were shown any more. */
    @Immutable
    data class Stale(val tasks: List<AskTaskChange>) : AskOutcome

    /** The last change, made [at] (ms), as undoing it would put it back; no [tasks]: nothing to undo. */
    @Immutable
    data class Last(val at: Long, val tasks: List<AskTaskChange>) : AskOutcome

    /** The last change is undone, but for [left] moves. */
    @Immutable
    data class Undone(val left: Int) : AskOutcome

    /** The first [count] of the picked tasks were made: fewer than picked when writing one failed. */
    @Immutable
    data class Made(val count: Int) : AskOutcome

    /** Nothing was made: others see what's in these [lists] by now, which wasn't said with their tasks. */
    @Immutable
    data class NowShared(val lists: List<String>) : AskOutcome

    @Immutable
    data class NeedsConsent(val consent: AskConsent) : AskOutcome

    @Immutable
    data class Setup(val problem: AskProblem) : AskOutcome

    @Immutable
    data class Failed(val failure: AskFailure) : AskOutcome

    data object NoModel : AskOutcome

    data object Stopped : AskOutcome

    data object Gone : AskOutcome
}

/** One request of "What was sent" (the core's `Entry`). */
@Immutable
data class AskEntry(val slot: Long, val at: Long, val provider: AskProvider?, val base: String, val model: String) {
    val host: String get() = hostOf(base)
}

/** The core's word on Ask, parsed on its thread. */
sealed interface AskNote {
    /** [problem]: why nothing was saved; [failed]: this device's store didn't answer. */
    @Immutable
    data class Setup(val setup: AskSetup, val problem: AskProblem?, val failed: Boolean) : AskNote

    /** Request [call] ended; [outcome] null: this device's store failed, and nothing was sent. */
    @Immutable
    data class Ended(val call: Int, val outcome: AskOutcome?) : AskNote

    @Immutable
    data class Sent(val entries: List<AskEntry>, val failed: Boolean) : AskNote

    /** What went out in [slot] [at] that time; null: it's gone. */
    @Immutable
    data class Request(val slot: Long, val at: Long, val text: String?) : AskNote

    companion object {
        /** The `done` of an Ask call ([call] as the core tells it); null for any other call. */
        fun parse(call: JSONObject, failed: Boolean): AskNote? = when (call.optString("call")) {
            "askSetup" -> Setup(
                AskSetup(call.optJSONObject("choice")?.let(::choice), call.optBoolean("key")),
                AskProblem.entries.firstOrNull { it.id == call.optString("problem") },
                failed,
            )
            "ask" -> Ended(call.getInt("asked"), call.optJSONObject("outcome")?.let(::outcome))
            "askSent" -> Sent(call.optJSONArray("entries").orEmpty { getJSONObject(it) }.map(::entry), failed)
            "askRequest" -> Request(
                call.getLong("slot"),
                call.getLong("at"),
                call.optJSONObject("prompt")?.let(::sentText),
            )
            else -> null
        }

        /** How [event] ends when the core isn't given it (a profile leaving its store): as when its store failed. */
        fun refused(event: JSONObject): AskNote? = when (event.optString("event")) {
            "models", "steps", "question", "make", "change", "lastChange", "undoChange" -> Ended(event.getInt("call"), null)
            "sent", "clearSent" -> Sent(emptyList(), true)
            "sentRequest" -> Request(event.getLong("slot"), event.getLong("at"), null)
            "open", "choose", "remove", "agree" -> Setup(AskSetup(null, false), null, true)
            else -> null
        }

        /** A request as it went out: what the model is told, the conversation so far, the question. */
        private fun sentText(o: JSONObject): String {
            val earlier = o.optJSONArray("earlier").orEmpty { getJSONObject(it) }.flatMap { listOf(it.getString("question"), it.getString("answer")) }
            return (listOf(o.getString("system")) + earlier + o.getString("user")).joinToString("\n\n")
        }

        private fun made(o: JSONObject) = AskMade(
            o.getString("title"),
            o.optJSONObject("list")?.let(::inList),
            if (o.isNull("date")) null else o.getString("date"),
            if (o.isNull("note")) null else o.getString("note"),
        )

        private fun inList(o: JSONObject) = AskInList(o.getString("id"), o.getString("name"), o.optBoolean("shared"))

        private fun change(o: JSONObject) = AskTaskChange(
            o.getString("id"),
            o.getString("title"),
            o.optJSONObject("list")?.let(::inList),
            o.optJSONArray("people").orEmpty { getString(it) },
            o.optJSONArray("fields").orEmpty { getJSONObject(it) }.mapNotNull(::field),
            o.optJSONArray("left").orEmpty { getJSONObject(it) }.map { AskLeft(it.getString("field"), it.getString("why")) },
        )

        private fun field(o: JSONObject): AskFieldChange? {
            val before = held(o.getJSONObject("before")) ?: return null
            val after = held(o.getJSONObject("after")) ?: return null
            return AskFieldChange(before, after, o.getBoolean("on"), if (o.isNull("why")) null else o.getString("why"), o.optInt("along"))
        }

        private fun held(o: JSONObject): AskHeld? = when (o.getString("field")) {
            "title" -> AskHeld.Title(o.getString("value"))
            "done" -> AskHeld.Done(o.getBoolean("value"))
            "start" -> AskHeld.Start(due(o))
            "deadline" -> AskHeld.Deadline(due(o))
            "priority" -> AskHeld.Priority(o.getInt("value"))
            "tags" -> AskHeld.Tags(o.getJSONArray("value").orEmpty { getString(it) })
            "list" -> AskHeld.InList(inList(o.getJSONObject("value")))
            else -> null
        }

        private fun due(o: JSONObject): AskDue? =
            o.optJSONObject("value")?.let { AskDue(it.getString("date"), if (it.isNull("time")) null else it.getString("time")) }

        private fun changes(o: JSONObject, key: String) = o.optJSONArray(key).orEmpty { getJSONObject(it) }.map(::change)

        private fun choice(o: JSONObject): AskChoice? =
            AskProvider.of(o.getString("provider"))?.let { AskChoice(it, o.getString("base"), o.getString("model")) }

        private fun entry(o: JSONObject) =
            AskEntry(o.getLong("slot"), o.getLong("at"), AskProvider.of(o.getString("provider")), o.getString("base"), o.getString("model"))

        private fun outcome(o: JSONObject): AskOutcome? = when (o.optString("outcome")) {
            "models" -> AskOutcome.Models(o.optJSONArray("models").orEmpty { getString(it) })
            "steps" -> AskOutcome.Steps(o.optJSONArray("steps").orEmpty { getString(it) })
            "answer" -> AskOutcome.Answer(
                o.getString("text"),
                o.optJSONArray("tasks").orEmpty { getJSONObject(it) }.map { AskAbout(it.getString("id"), it.getString("title"), it.getString("list")) },
                o.optJSONArray("make").orEmpty { getJSONObject(it) }.map(::made),
                changes(o, "change"),
                o.optInt("more"),
            )
            "changed" -> AskOutcome.Changed(o.optInt("left"))
            "stale" -> AskOutcome.Stale(changes(o, "tasks"))
            "last" -> AskOutcome.Last(o.getLong("at"), changes(o, "tasks"))
            "undone" -> AskOutcome.Undone(o.optInt("left"))
            "made" -> AskOutcome.Made(o.getJSONArray("ids").length())
            "nowShared" -> AskOutcome.NowShared(o.getJSONArray("lists").orEmpty { getString(it) })
            "noModel" -> AskOutcome.NoModel
            "needsConsent" -> AskProvider.of(o.getString("provider"))?.let { p ->
                val shared = o.optJSONArray("shared").orEmpty { getJSONObject(it) }.map { AskShared(it.getString("id"), it.getString("name")) }
                AskOutcome.NeedsConsent(AskConsent(p, o.getString("base"), o.getString("host"), if (o.isNull("home")) null else o.getString("home"), shared))
            }
            "setup" -> AskProblem.entries.firstOrNull { it.id == o.optString("problem") }?.let(AskOutcome::Setup)
            "failed" -> AskOutcome.Failed(AskFailure(o.getString("kind"), if (o.isNull("message")) null else o.getString("message")))
            "stopped" -> AskOutcome.Stopped
            "gone" -> AskOutcome.Gone
            else -> null
        }

        private fun <T> JSONArray?.orEmpty(at: JSONArray.(Int) -> T): List<T> = if (this == null) emptyList() else List(length()) { at(it) }
    }
}

/** An address's host and port, as the person is told it; the address itself where it isn't one. */
internal fun hostOf(base: String): String = runCatching { URI(base.trim()).authority }.getOrNull() ?: base.trim()
