package com.ensydo.nativeapp.screens.settings

import android.util.Log
import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.core.ScreenSource
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/** Notes, or parts of them, that can't come in: [why] (the core's `LeftWhy`), how many, and the first few by name. */
@Immutable
data class KeepLeft(val why: String, val count: Int, val names: List<String>) {
    // The names are content: never in a log.
    override fun toString() = "KeepLeft($why, $count)"
}

/** What the core found in a Takeout (`KeepPreview`). */
@Immutable
data class KeepFound(val notes: Int, val checklists: Int, val archived: Int, val labels: Int, val pictures: Int, val files: Int, val left: List<KeepLeft>) {
    val count: Int get() = notes + checklists

    companion object {
        fun parse(json: JSONObject) = KeepFound(
            json.getInt("notes"), json.getInt("checklists"), json.getInt("archived"), json.getInt("labels"), json.getInt("pictures"), json.getInt("files"),
            json.getJSONArray("left").let { a ->
                List(a.length()) { i ->
                    val l = a.getJSONObject(i)
                    val names = l.getJSONArray("names")
                    KeepLeft(l.getString("why"), l.getInt("count"), List(names.length()) { names.getString(it) })
                }
            },
        )
    }
}

/** A picture to put on a note that's here now (the core's `KeepAttach`): at [entry] in the zip. */
data class KeepAttach(val item: String, val entry: String, val name: String, val kind: String, val addedAt: String) {
    override fun toString() = "KeepAttach($item)"
}

/** What an import of Keep's notes made (the core's `KeepMade`). */
@Immutable
data class KeepMade(val lists: Int = 0, val notes: Int = 0, val already: Int = 0, val attach: List<KeepAttach> = emptyList(), val list: String? = null) {
    companion object {
        fun parse(json: JSONObject) = KeepMade(
            json.optInt("lists"), json.optInt("notes"), json.optInt("already"),
            (json.optJSONArray("attach") ?: JSONArray()).let { a ->
                List(a.length()) { i -> a.getJSONObject(i).let { KeepAttach(it.getString("item"), it.getString("entry"), it.getString("name"), it.getString("kind"), it.getString("addedAt")) } }
            },
            list = json.optString("list").takeIf { it.isNotEmpty() && !json.isNull("list") },
        )
    }
}

/** Google Keep's page: the files picked and what's in them. */
@Immutable
data class KeepState(
    val reading: Boolean = false,
    /** Couldn't be opened at all: its reason. */
    val failed: String? = null,
    /** The files without a note in them, by name. */
    val not: List<String> = emptyList(),
    val found: KeepFound? = null,
    /** Its notes were sent to come in: only what stays out is still shown. */
    val sent: Boolean = false,
)

/**
 * Settings › Import › Google Keep (KeepImport.svelte): the Takeout is read here off the main
 * thread ([KeepTakeout]) and counted by the core's `import_keep` reader; Import sends the core's
 * `keep` event (DR-2), and [run] follows it and puts the pictures on the notes.
 */
class KeepImporter(private val screens: ScreenSource, private val run: ImportRun, private val scope: CoroutineScope) {
    private val _state = MutableStateFlow(KeepState())
    val state: StateFlow<KeepState> = _state.asStateFlow()

    /** The Takeout read and what the `keep` event sends of it; [run]'s once sent. */
    private var takeout: KeepTakeout? = null
    private var input: JSONObject? = null

    /** The picks so far: one that ends after a newer one is dropped. */
    private var generation = 0

    @Synchronized
    fun open(words: KeepWords, files: () -> List<PickedPlaces>) {
        val pick = ++generation
        letGo()
        _state.value = KeepState(reading = true)
        run.clear(ImportRun.KEEP)
        scope.launch(Dispatchers.IO) {
            var read: KeepTakeout? = null
            var asked: JSONObject? = null
            val next = try {
                val picked = files()
                read = KeepTakeout.read(picked)
                asked = read.input(words)
                val found = screens.importKeep(asked.toString())?.let { KeepFound.parse(JSONObject(it)) }
                KeepState(found = found, not = if (found == null) picked.map { it.name } else read.unread)
            } catch (e: Exception) {
                // Its kind, never the file's content.
                Log.w("KeepImporter", "a Takeout couldn't be read: ${e::class.simpleName}")
                KeepState(failed = e.message ?: e::class.simpleName.orEmpty())
            } catch (e: OutOfMemoryError) {
                Log.w("KeepImporter", "a Takeout is too big to read")
                KeepState(failed = e::class.simpleName.orEmpty())
            }
            finish(pick, next, read, asked)
        }
    }

    @Synchronized
    private fun finish(pick: Int, next: KeepState, read: KeepTakeout?, asked: JSONObject?) {
        if (pick != generation || next.found == null) read?.close()
        if (pick != generation) return
        if (next.found != null) {
            takeout = read
            input = asked
        }
        _state.value = next
    }

    @Synchronized
    fun import() {
        val from = takeout ?: return
        val what = input ?: return
        val found = _state.value.found ?: return
        if (found.count == 0 || run.running.value != null) return
        val now = System.currentTimeMillis()
        run.startKeep(found.count, from)
        takeout = null
        input = null
        _state.value = KeepState(found = found, sent = true)
        screens.send { JSONObject().put("feature", "import").put("event", "keep").put("now", now).put("input", what) }
    }

    /** The page is gone: a Takeout read and not brought in is closed. */
    @Synchronized
    fun close() {
        generation++
        letGo()
    }

    private fun letGo() {
        takeout?.close()
        takeout = null
        input = null
    }
}
