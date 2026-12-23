package com.ensydo.nativeapp.screens.settings

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.ui.ListGlyph
import org.json.JSONArray
import org.json.JSONObject

/** A list a file holds (the core's `file::FoundList`): its name without its emoji, that emoji, its folder and tasks. */
@Immutable
data class FoundList(val name: String, val icon: ListGlyph?, val folder: String?, val archived: Boolean, val tasks: Int)

/** A folder or list of the file whose name one here has (`file::FileClash`); [lists]: the file's lists it's about. */
@Immutable
data class FileClash(val key: String, val name: String, val folder: Boolean, val lists: List<Int>)

/** A file that couldn't be read (`notIt`: not one of the source's; `noTasks`: none in it). */
@Immutable
data class FileProblem(val file: String, val noTasks: Boolean)

/** The lists of one folder of the file, in its order ([folder] null: no folder, "Lists"): their indexes. */
@Immutable
data class FoundFolder(val folder: String?, val lists: List<Int>)

/** What a file import does with a list (`file::ListChoice`), as the event names it. */
enum class ListChoice(val word: String) { Keep("keep"), Omit("omit"), Archive("archive") }

/**
 * What the files read hold (the core's `import_file` reader, FileImport.svelte's `lists`,
 * `clashes` and the per-file errors). The core's JSON is read here only.
 */
@Immutable
data class FileFound(
    val lists: List<FoundList>,
    val tasks: Int,
    val clashes: List<FileClash>,
    val problems: List<FileProblem>,
) {
    /** The lists by folder, in the file's order (FileImport.svelte's `groups`). */
    val folders: List<FoundFolder> by lazy {
        val out = mutableListOf<Pair<String?, MutableList<Int>>>()
        lists.forEachIndexed { i, l ->
            val at = out.firstOrNull { it.first == l.folder }
            if (at != null) at.second.add(i) else out.add(l.folder to mutableListOf(i))
        }
        out.map { (f, ls) -> FoundFolder(f, ls.toList()) }
    }

    /** Each list's choice to start with (the web's `picked`): Archive when the file says it's archived, else Keep. */
    fun firstChoices(): List<ListChoice> = lists.map { if (it.archived) ListChoice.Archive else ListChoice.Keep }

    /**
     * The clashes to ask about with these [choices] (`shownClashes`, as `file::FileClash::lists`
     * says): a list's while one of its lists is Keep (an archived one is always its own), a
     * folder's while one of its lists isn't Omit.
     */
    fun shownClashes(choices: List<ListChoice>): List<FileClash> = clashes.filter { c ->
        c.lists.any { i -> choices.getOrNull(i).let { if (c.folder) it != ListChoice.Omit else it == ListChoice.Keep } }
    }

    companion object {
        fun parse(json: JSONObject): FileFound {
            val lists = json.optJSONArray("lists") ?: JSONArray()
            val clashes = json.optJSONArray("clashes") ?: JSONArray()
            val errors = json.optJSONArray("errors") ?: JSONArray()
            return FileFound(
                lists = List(lists.length()) { i ->
                    val l = lists.getJSONObject(i)
                    FoundList(
                        name = l.getString("name"),
                        icon = l.optString("icon").takeIf { !l.isNull("icon") && it.startsWith(EMOJI) }?.let { ListGlyph.Emoji(it.removePrefix(EMOJI)) },
                        folder = l.optString("folder").takeIf { !l.isNull("folder") && it.isNotEmpty() },
                        archived = l.optBoolean("archived"),
                        tasks = l.optInt("tasks"),
                    )
                },
                tasks = json.optInt("tasks"),
                clashes = List(clashes.length()) { i ->
                    val c = clashes.getJSONObject(i)
                    val of = c.getJSONArray("lists")
                    FileClash(c.getString("key"), c.getString("name"), c.optString("kind") == "folder", List(of.length()) { of.getInt(it) })
                },
                problems = List(errors.length()) { i ->
                    val e = errors.getJSONObject(i)
                    FileProblem(e.optString("file"), e.optString("error") == "noTasks")
                },
            )
        }

        private const val EMOJI = "emoji:"
    }
}
