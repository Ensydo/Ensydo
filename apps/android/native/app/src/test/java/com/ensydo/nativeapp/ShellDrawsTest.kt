package com.ensydo.nativeapp

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The shell draws, the core decides (AGENTS.md; crates/docs/core-pattern.md, "Screens: the view
 * models"): Kotlin parses the core's screen models, draws them and sends events. This reads the
 * app's sources and fails where Kotlin outside a screen model's parser reads a task's or record's
 * fields from JSON, or sorts, filters or groups tasks: that's the core's work, done on the core's
 * screen (a missing field or order goes there, with its Rust test).
 */
class ShellDrawsTest {
    @Test
    fun onlyTheScreenModelsParsersReadTaskFieldsAndNothingSortsFiltersOrGroupsTasks() {
        val root = File("src/main/java")
        val files = root.walkTopDown().filter { it.isFile && it.extension == "kt" }.toList()
        assertTrue("the app's sources at ${root.absolutePath}", files.size > 20)
        val found = files.flatMap { f -> Shell.violations(f.relativeTo(root).invariantSeparatorsPath, f.readText()) }
        assertEquals("Kotlin that computes what the core should (AGENTS.md, \"The shell draws, the core decides\")", emptyList<String>(), found)
    }

    @Test
    fun theCheckCatchesWhatItIsFor() {
        val at = "com/ensydo/nativeapp/ui/Foo.kt"
        assertEquals(1, Shell.violations(at, """val t = o.getString("title")""").size)
        assertEquals(1, Shell.violations(at, """val d = o.optJSONObject("deadline")""").size)
        assertEquals(1, Shell.violations(at, """val r = rows.sortedBy { it.order }""").size)
        assertEquals(1, Shell.violations(at, """val g = tasks.groupBy { it.listId }""").size)
        assertEquals(1, Shell.violations(at, """val open = tasks.filter { !it.done }""").size)
        assertEquals(1, Shell.violations(at, """val open = model.rows.filterNot { x -> x.done }""").size)
        assertEquals(1, Shell.violations(at, """val (a, b) = items.partition { it.done }""").size)
        // A screen model's parser reads the core's model; comments and events are fine.
        assertEquals(0, Shell.violations("com/ensydo/nativeapp/screens/today/TodayModel.kt", """o.getString("title")""").size)
        // A view model isn't a parser.
        assertEquals(1, Shell.violations("com/ensydo/nativeapp/AppViewModel.kt", """o.getString("title")""").size)
        // After a block comment, the line is the file's.
        assertTrue(Shell.violations(at, "/**\n * doc\n */\nval t = o.getString(\"title\")").single().contains("Foo.kt:4:"))
        assertEquals(0, Shell.violations(at, """// rows.sortedBy { it.order } is the core's""").size)
        assertEquals(0, Shell.violations(at, """JSONObject().put("completedAt", at)""").size)
        assertEquals(0, Shell.violations(at, """val row = rows.firstOrNull { it.id == id }""").size)
        // The core's own sort option, as a value, is drawn.
        assertEquals(0, Shell.violations(at, """OptionRow(sortLabel(s), s == o.sort)""").size)
    }
}

private object Shell {
    /** A task's or record's fields, as the core's JSON names them. */
    private const val FIELDS = "title|done|completedAt|deletedAt|listId|spaceId|start|deadline|priority|tags|section|" +
        "parent|order|body|checklist|repeat|pinnedAt|assignee|snoozedUntil|reminders|payload|fields|subtasks"

    private val read = Regex("""\.(get|opt)\w*\(\s*"($FIELDS)"""")
    private val sortOrGroup = Regex("""\.(sort|sorted|sortBy|sortByDescending|sortWith|sortedBy|sortedByDescending|sortedWith|sortedDescending|groupBy|groupingBy|partition)\s*[({]""")
    private val filterTasks = Regex("""\b\w*(task|tasks|row|rows|item|items|subtasks|Tasks|Rows|Items)\??\.(filter\w*)\b""")
    private val filterOnTaskField = Regex("""\.(filter\w*)\s*\{[^}]*\.(done|completedAt|deadline|start|priority|listId|section|tags)\b""")

    /** The screen models' parsers: they read the core's JSON into values, in the core's order. */
    private fun parser(path: String) =
        path.endsWith("Model.kt") && !path.endsWith("ViewModel.kt") ||
            path.endsWith("/TaskRow.kt") && !path.contains("/ui/") ||
            path.endsWith("/screens/Stubs.kt") ||
            path.endsWith("/core/Browse.kt")

    /** Sorts that aren't of tasks, and why. */
    private val sortsAllowed = mapOf(
        "com/ensydo/nativeapp/ui/Sheet.kt" to "a sheet's snap points",
        "com/ensydo/nativeapp/notes/NoteLinks.kt" to "the links' ranges in the note's text",
        "com/ensydo/nativeapp/core/ScreenHub.kt" to "a screen key's JSON, canonical",
        "com/ensydo/nativeapp/ui/IconsModel.kt" to "the icon picker's recently picked, by use (the web's UseFrecency)",
        "com/ensydo/nativeapp/ui/PlusRoom.kt" to "the drawn gaps for a dragged +, from the top",
        "com/ensydo/nativeapp/capture/QuickAdds.kt" to "the events waiting to be written, in the order they were made",
        "com/ensydo/nativeapp/capture/KeptShares.kt" to "the shares waiting to be saved, in the order they came in",
    )

    /** JSON reads of a field's name that aren't a record's, and why. */
    private val readsAllowed = mapOf(
        "com/ensydo/nativeapp/core/Driver.kt" to setOf("body"), // an HTTP request's body in the core's effect
        "com/ensydo/nativeapp/core/ModelRequests.kt" to setOf("body"), // the same, of a request to Ask's model
        "com/ensydo/nativeapp/screens/list/ListLook.kt" to setOf("done"), // a view config's board Completed column, kept as the core wrote it
        "com/ensydo/nativeapp/store/ReviewPrompt.kt" to setOf("done"), // the core's own answer (its AllDone screen): nothing is left in the list
        "com/ensydo/nativeapp/capture/KeptShares.kt" to setOf("title"), // what another app shared: no task yet
        "com/ensydo/app/QuickAddActivity.kt" to setOf("title", "body"), // what was typed on the card, back in its own fields: no task yet
    )

    fun violations(path: String, source: String): List<String> {
        val code = source
            // A block comment keeps its lines, so a finding's line number is the file's.
            .replace(Regex("""/\*.*?\*/""", RegexOption.DOT_MATCHES_ALL)) { m -> "\n".repeat(m.value.count { it == '\n' }) }
            .lines()
            .map { it.replace(Regex("""(^|\s)//.*$"""), "") }
        val out = mutableListOf<String>()
        code.forEachIndexed { i, line ->
            val at = "$path:${i + 1}: ${line.trim()}"
            if (!parser(path)) {
                read.findAll(line).filter { it.groupValues[2] !in readsAllowed[path].orEmpty() }.forEach { _ -> out += "reads a task's field: $at" }
            }
            if (path !in sortsAllowed && sortOrGroup.containsMatchIn(line)) out += "sorts or groups: $at"
            if (filterTasks.containsMatchIn(line) || filterOnTaskField.containsMatchIn(line)) out += "filters tasks: $at"
        }
        return out
    }
}
