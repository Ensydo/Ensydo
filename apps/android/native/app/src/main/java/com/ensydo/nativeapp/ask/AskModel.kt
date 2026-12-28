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
data class AskInList(val id: String, val name: String, val shared: Boolean)

/** A task the answer is about (the core's `AboutTask`). */
@Immutable
data class AskAbout(val id: String, val title: String, val list: String)

/** A task the model suggests making (the core's `MadeTask`); no [list]: the Inbox. [date]: `YYYY-MM-DD`. */
@Immutable
data class AskMade(val title: String, val list: AskInList?, val date: String?, val note: String?) {
    fun json(): JSONObject = JSONObject()
        .put("title", title)
        .put("list", list?.let { JSONObject().put("id", it.id).put("name", it.name).put("shared", it.shared) } ?: JSONObject.NULL)
        .put("date", date ?: JSONObject.NULL)
        .put("note", note ?: JSONObject.NULL)
}

/** How a request ended (the core's `Outcome`). */
sealed interface AskOutcome {
    @Immutable
    data class Models(val models: List<String>) : AskOutcome

    @Immutable
    data class Steps(val steps: List<String>) : AskOutcome

    /** The answer in plain text, the tasks it's about and those to [make], once picked. */
    @Immutable
    data class Answer(val text: String, val tasks: List<AskAbout>, val make: List<AskMade>) : AskOutcome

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
            "models", "steps", "question", "make" -> Ended(event.getInt("call"), null)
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
            o.optJSONObject("list")?.let { AskInList(it.getString("id"), it.getString("name"), it.optBoolean("shared")) },
            if (o.isNull("date")) null else o.getString("date"),
            if (o.isNull("note")) null else o.getString("note"),
        )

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
            )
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
