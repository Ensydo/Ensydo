package com.ensydo.nativeapp.screens.settings

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File

/** A row of pasted text's preview (the core's `import::PreviewRow`): a task, its depth, and the section starting above it. */
@Immutable
data class PastedRow(
    val title: String,
    val depth: Int,
    val section: String?,
    val done: Boolean,
    /** Its start: "YYYY-MM-DD", days from today, whether this year, and "HH:MM". */
    val date: String?,
    val days: Long,
    val thisYear: Boolean,
    val time: String?,
    val tags: List<String>,
    val priority: Int,
)

/** A list pasted text can go into. */
@Immutable
data class ImportTarget(val id: String, val name: String)

/** What pasted text reads as (the core's `import_pasted` reader). */
@Immutable
data class PastedPreview(
    /** A `# heading` above everything: the new list's name, unless one is typed. */
    val title: String?,
    val count: Int,
    val sections: Int,
    val rows: List<PastedRow>,
    val lists: List<ImportTarget>,
) {
    companion object {
        fun parse(json: JSONObject): PastedPreview {
            val rows = json.getJSONArray("rows")
            val lists = json.getJSONArray("lists")
            return PastedPreview(
                title = json.optString("title").takeIf { !json.isNull("title") && it.isNotEmpty() },
                count = json.getInt("count"),
                sections = json.getInt("sections"),
                rows = List(rows.length()) { i ->
                    val r = rows.getJSONObject(i)
                    val start = r.optJSONObject("start")
                    val tags = r.getJSONArray("tags")
                    PastedRow(
                        title = r.getString("title"),
                        depth = r.getInt("depth"),
                        section = r.optString("section").takeIf { !r.isNull("section") && it.isNotEmpty() },
                        done = r.getBoolean("done"),
                        date = start?.getString("date"),
                        days = start?.getLong("days") ?: 0,
                        thisYear = start?.getBoolean("thisYear") ?: true,
                        time = start?.optString("time")?.takeIf { !start.isNull("time") && it.isNotEmpty() },
                        tags = List(tags.length()) { tags.getString(it) },
                        priority = r.getInt("priority"),
                    )
                },
                lists = List(lists.length()) { i -> lists.getJSONObject(i).let { ImportTarget(it.getString("id"), it.getString("name")) } },
            )
        }
    }
}

/** What a Todoist account holds (the core's `import_todoist` reader): its projects and tasks. */
@Immutable
data class TodoistFound(val lists: Int, val tasks: Int) {
    companion object {
        fun parse(json: JSONObject) = TodoistFound(json.getInt("lists"), json.getInt("tasks"))
    }
}

/** What an import counts (the web's `unit`): Google Keep's notes, then their pictures and files. */
enum class ImportUnit { Tasks, Notes, Files }

/** The import that runs (the web's `importProgress.current`): which [source], [done] of [total] tasks. */
@Immutable
data class ImportRunning(val source: String, val done: Int = 0, val total: Int = 0, val unit: ImportUnit = ImportUnit.Tasks)

/** How the last import ended (the web's `importProgress.outcome`): what it made, or why it stopped; [into]: the list it went into. Google Keep's also: the notes [already] here, their pictures [coming] and those that [filesFailed], and the [list] to open. */
@Immutable
data class ImportEnded(val source: String, val lists: Int, val tasks: Int, val error: String?, val into: String, val already: Int = 0, val coming: Int = 0, val filesFailed: Int = 0, val list: String? = null)

/**
 * Whether a Google Keep import is under way, as a file so it's still known after the app was
 * ended in the middle. It's among the taken files, so it goes with them at a sign-out. One thing at
 * a time and in order, off the main thread.
 */
// @feature:import.google-keep
class KeepOpen(private val scope: CoroutineScope, fileOf: () -> File) {
    private val io = Dispatchers.IO.limitedParallelism(1)
    private val file by lazy(fileOf)

    fun begin() {
        scope.launch(io) {
            runCatching {
                file.parentFile?.mkdirs()
                file.createNewFile()
            }
        }
    }

    fun end() {
        scope.launch(io) { file.delete() }
    }

    suspend fun there(): Boolean = withContext(io) { file.isFile }
}

/**
 * The import running and how the last one ended (the web's `import-progress.svelte.ts`), held by
 * the app (AppViewModel), so it carries on and is still told when Settings was left meanwhile. The
 * core says how far ([progress]) and when it ended ([end]).
 */
class ImportRun(private val keepOpen: KeepOpen? = null) {
    private val _running = MutableStateFlow<ImportRunning?>(null)
    val running: StateFlow<ImportRunning?> = _running.asStateFlow()
    private val _ended = MutableStateFlow<ImportEnded?>(null)
    val ended: StateFlow<ImportEnded?> = _ended.asStateFlow()
    private var into = ""

    /** [source]'s import was sent: [total] tasks, into the list named [into] (or new lists). */
    fun start(source: String, total: Int, into: String = "") {
        this.into = into
        _ended.value = null
        _running.value = ImportRunning(source, 0, total)
    }

    fun progress(done: Int, total: Int) = _running.update { it?.copy(done = done, total = total) }

    fun end(lists: Int, tasks: Int, error: String?) {
        val was = _running.value ?: return
        _running.value = null
        _ended.value = ImportEnded(was.source, lists, tasks, error, into)
    }

    private val _cutOff = MutableStateFlow(false)

    /** The last Google Keep import didn't finish: the app was ended, or it stopped, before all of it was here. */
    val cutOff: StateFlow<Boolean> = _cutOff.asStateFlow()

    /** Google Keep's page is on screen: says whether the last import was cut off. */
    suspend fun lookForCutOff() {
        val was = keepOpen?.there() ?: return
        _cutOff.value = was && takeout == null
    }

    /** The Takeout a Google Keep import takes its pictures from, until it ended. */
    private var takeout: KeepTakeout? = null

    /** Google Keep's import was sent: [total] notes, their pictures in [from], which is closed here. */
    fun startKeep(total: Int, from: KeepTakeout) {
        start(KEEP, total)
        _running.update { it?.copy(unit = ImportUnit.Notes) }
        takeout?.close()
        takeout = from
        _cutOff.value = false
        keepOpen?.begin()
    }

    /**
     * The core brought Keep's notes in ([made]), or stopped ([error]): their pictures follow, put on
     * the notes by [attach], which tells how far it is and gives how many it couldn't.
     */
    suspend fun keepMade(made: KeepMade, error: String?, attach: suspend (KeepTakeout, List<KeepAttach>, (Int) -> Unit) -> Int) {
        val from = takeout ?: return
        val total = made.attach.size
        try {
            val failed = if (error != null || total == 0) 0 else {
                _running.value = ImportRunning(KEEP, 0, total, ImportUnit.Files)
                attach(from, made.attach) { done -> progress(done, total) }
            }
            // (Signed out meanwhile: nothing to say.)
            if (takeout !== from) return
            _running.value = null
            if (error == null) keepOpen?.end() else _cutOff.value = keepOpen != null
            _ended.value = ImportEnded(KEEP, made.lists, made.notes, error, "", made.already, if (error == null) total - failed else 0, failed, made.list)
        } finally {
            from.close()
            if (takeout === from) takeout = null
        }
    }

    /** Signed out: nothing runs any more (the core that ran it is closed), and the last outcome, which names a list, goes with the account. */
    fun reset() {
        into = ""
        takeout?.close()
        takeout = null
        _running.value = null
        _ended.value = null
        _cutOff.value = false
    }

    /** [source]'s last outcome put away (a new read or text). */
    fun clear(source: String) = _ended.update { it?.takeIf { e -> e.source != source } }

    companion object {
        /** Google Keep, the source. */
        const val KEEP = "keep"
    }
}
