package com.ensydo.nativeapp.screens.settings

import android.util.Log
import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.core.ScreenSource
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/**
 * A file import's page (FileImport.svelte): the files picked, what the core found in them, and
 * the user's choices: per list Keep · Omit · Archive, per clash Add to mine (else Keep both).
 */
@Immutable
data class FileImportState(
    val source: String,
    val reading: Boolean = false,
    /** Couldn't be opened at all (the picker's file gone): its reason. */
    val failed: String? = null,
    val found: FileFound? = null,
    val choices: List<ListChoice> = emptyList(),
    /** The clash keys to add to the one here (`mergeChoice` true). */
    val merge: Set<String> = emptySet(),
) {
    /** The clashes to ask about now. */
    val clashes: List<FileClash> get() = found?.shownClashes(choices).orEmpty()
}

/**
 * Settings › Import from a file (TickTick, Google Tasks, .ics): the files are read here off the
 * main thread and handed to the core's `import_file` reader as text; Import sends the core's
 * `file` event with the same texts and the choices (DR-2), and [run] follows it.
 */
class FileImporter(private val screens: ScreenSource, private val run: ImportRun, private val scope: CoroutineScope) {
    private val _state = MutableStateFlow<FileImportState?>(null)
    val state: StateFlow<FileImportState?> = _state.asStateFlow()

    /** The texts read, as the `file` event sends them again; dropped once imported. */
    private var texts: List<FileText> = emptyList()

    /**
     * Counts the picks and the pages put away: a read writes its [texts] and state only if none
     * came after it, both under this object's lock, so a preview is always of the files sent.
     */
    private var generation = 0

    /** [source]'s page is shown: a page of another source's is put away. */
    @Synchronized
    fun show(source: String) {
        if (_state.value?.source != source) {
            generation++
            texts = emptyList()
            _state.value = FileImportState(source)
        }
    }

    /** The files picked for [source] ([files] opens them, blocking): read and previewed by the core. */
    @Synchronized
    fun open(source: String, files: () -> List<PickedFile>) {
        val pick = ++generation
        _state.value = FileImportState(source, reading = true)
        texts = emptyList()
        run.clear(source)
        scope.launch(Dispatchers.IO) {
            var read: List<FileText> = emptyList()
            val next = try {
                read = FileImportFiles.texts(source, files())
                val input = JSONObject().put("source", source).put("files", filesJson(read)).put("now", System.currentTimeMillis())
                val found = screens.importFile(input.toString())?.let { FileFound.parse(JSONObject(it)) }
                FileImportState(source, found = found, choices = found?.firstChoices().orEmpty())
            } catch (e: Exception) {
                // Its kind and message, never the file's content.
                Log.w("FileImporter", "a file to import couldn't be read: ${e::class.simpleName}")
                FileImportState(source, failed = e.message ?: e::class.simpleName.orEmpty())
            } catch (e: OutOfMemoryError) {
                // Files too big to hold: the page says so and the app goes on.
                Log.w("FileImporter", "a file to import is too big to read")
                FileImportState(source, failed = e::class.simpleName.orEmpty())
            }
            finish(pick, next, read)
        }
    }

    /** What the pick number [pick] read, unless another pick or page came since. */
    @Synchronized
    private fun finish(pick: Int, next: FileImportState, read: List<FileText>) {
        if (pick != generation) return
        texts = if (next.found?.lists?.isNotEmpty() == true) read else emptyList()
        _state.value = next
    }

    fun choose(list: Int, choice: ListChoice) = _state.update { s ->
        s?.copy(choices = s.choices.mapIndexed { i, c -> if (i == list) choice else c })
    }

    fun merge(key: String, on: Boolean) = _state.update { s -> s?.copy(merge = if (on) s.merge + key else s.merge - key) }

    /** Brings the lists in as chosen; [personalName]: "Personal" in the user's language, the area made first when a folder makes one. */
    @Synchronized
    fun import(personalName: String) {
        val s = _state.value ?: return
        val found = s.found ?: return
        if (texts.isEmpty() || run.running.value != null || s.choices.all { it == ListChoice.Omit }) return
        val sent = texts
        val now = System.currentTimeMillis()
        // The total the core counts again with its first progress.
        run.start(s.source, found.tasks)
        screens.send {
            JSONObject().put("feature", "import").put("event", "file").put("now", now).put("source", s.source)
                .put("files", filesJson(sent))
                .put("choices", JSONArray(s.choices.map { it.word }))
                .put("merge", JSONArray(s.merge.toList()))
                .put("personalName", personalName)
        }
        texts = emptyList()
        _state.value = FileImportState(s.source)
    }

    private fun filesJson(files: List<FileText>) = JSONArray(files.map { JSONObject().put("name", it.name).put("text", it.text) })

    companion object {
        const val TICKTICK = "ticktick"
        const val GOOGLE = "google"
        const val ICS = "ics"
    }
}
