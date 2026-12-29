package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.WhenChip
import com.ensydo.nativeapp.notes.NotesCore
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.awaitNotes
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.testing.setContentStillCaret
import com.ensydo.nativeapp.ui.dates.WhenModel
import com.ensydo.nativeapp.ui.dates.emptyCard
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * An existing task's card at rest at 412 dp with its notes (the core's rows of the notes editor's sample note),
 * light and dark, against the recorded images in app/screenshots.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TaskCardScreenshotTest {
    private val compose = composeRule()

    // Robolectric needs the activity the compose rule starts known to the package manager.
    private val activity = object : ExternalResource() {
        override fun before() {
            val app = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>()
            org.robolectric.Shadows.shadowOf(app.packageManager)
                .addActivityIfNotPresent(android.content.ComponentName(app, androidx.activity.ComponentActivity::class.java))
        }
    }

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(activity).around(compose)

    private val task = TaskRow("t1", "Write the report", done = false, listId = "list")
    // The core's rows of the sample note (`markdown_open` of notes-sample.md), as the notes editor's screenshots use them.
    private val note = javaClass.getResource("/notes-sample.md")!!.readText()
    private val core = object : NotesCore {
        private val rows = javaClass.getResource("/notes-sample.json")!!.readText()
        override fun open(markdown: String) = rows
        override fun edit(doc: String, caret: String, edit: String) = error("a screenshot edits nothing")
    }

    /** The web's reference card (e2e card screenshots): a short task with no note. */
    private val short = TaskRow("t2", "Send the invoice", done = false, listId = "inbox", priority = 3)

    /** And its chips: the deadline in two days, high priority. */
    private val shortFacts = CardFacts(
        whenChip = WhenChip(deadline = DateFact("2026-12-17", null, 2, "weekday"), left = 2),
        priority = 3,
    )

    /** The web's "Plan the trip" (card-full at 412 px): assigned, two tags, an unread comment. */
    private val trip = TaskRow("t3", "Plan the trip", done = false, listId = "inbox")
    private val tripFacts = CardFacts(
        tags = listOf("work", "travel"),
        tagColors = mapOf("work" to "purple", "travel" to "orange"),
        comments = 1,
        unread = true,
        assignee = com.ensydo.nativeapp.CardAssignee("u2", "Sam Lee", you = false, color = "teal", letters = "SL"),
    )

    private fun capture(name: String, task: TaskRow = this.task, body: String? = note, full: Boolean = false, facts: CardFacts = CardFacts(), section: String? = null) {
        compose.setContent {
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    TaskCardOverlay(
                        req = CardRequest(task, CardOrigin.None),
                        listName = if (section == null) "Inbox" else "Household",
                        inInbox = section == null,
                        sectionName = section,
                        pages = CardPages(move = if (section == null) null else ({ {} })),
                        rowRect = { null },
                        onSave = {},
                        onRename = { _, _ -> },
                        body = body,
                        notesCore = core,
                        links = com.ensydo.nativeapp.notes.sampleLinks,
                        facts = facts,
                        onRestore = {},
                        onDone = {},
                        onCheckOff = {},
                        onUncheck = {},
                        startFull = full,
                    )
                }
            }
        }
        // The notes: the core opens them on its own thread, and the editor draws nothing until then.
        if (body != null) compose.awaitNotes()
        compose.onRoot().captureRoboImage("screenshots/$name.png")
    }

    @Test
    @Config(qualifiers = "w412dp-h700dp-xxhdpi")
    fun light() = capture("task-card-light")

    @Test
    @Config(qualifiers = "w412dp-h700dp-night-xxhdpi")
    fun dark() = capture("task-card-dark")

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun shortLight() = capture("task-card-short-light", short, body = null, facts = shortFacts)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun fullLight() = capture("task-card-full-light", short, body = null, full = true, facts = shortFacts)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun fullDark() = capture("task-card-full-dark", short, body = null, full = true, facts = shortFacts)

    // @feature:tasks.assign
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun chipsLight() = capture("task-card-chips-light", trip, body = null, facts = tripFacts)

    // @feature:tasks.subtasks
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun parentLight() = capture("task-card-parent-light", short, body = null, facts = shortFacts.copy(parent = com.ensydo.nativeapp.CardParent("p", "Close the books")))

    /** One in the trash, opened again by its link: the note over its title. */
    private fun trashed(name: String) = capture(name, short, body = null, facts = shortFacts.copy(trashed = true))

    // @feature:history.trash-note
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun trashedLight() = trashed("task-card-trashed-light")

    // @feature:history.trash-note
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun trashedDark() = trashed("task-card-trashed-dark")

    /** Where it is: its list with a calm ⌄, its section small under it (docs/design.md, "An open task's place and band"). */
    // @feature:tasks.move
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun placeLight() = capture("task-card-place-light", trip, body = null, facts = tripFacts, section = "Weekend")

    /** A new task's band at its fullest on a narrow phone: every button its size, the list's long name cut off. */
    private fun captureNew(name: String, title: String) {
        compose.setContentStillCaret {
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    TaskCardOverlay(
                        req = CardRequest(null, CardOrigin.None, text = title),
                        listName = "Kitchen renovation and garden",
                        inInbox = false,
                        rowRect = { null },
                        onSave = {},
                        onAddAgain = { _, _, _, _ -> },
                        onRename = { _, _ -> },
                        notesCore = core,
                        onDraftChecklist = { null },
                        dates = WhenModel.parse(JSONObject(emptyCard)),
                        onDone = {},
                        onCheckOff = {},
                        onUncheck = {},
                    )
                }
            }
        }
        compose.awaitNotes()
        for (tag in listOfNotNull("new-task-again", "new-task-save".takeIf { title.isNotEmpty() })) compose.onNodeWithTag(tag).assertWidthIsEqualTo(42.dp).assertHeightIsEqualTo(42.dp)
        compose.onRoot().captureRoboImage("screenshots/$name.png")
    }

    // @feature:tasks.add-again
    @Test
    @Config(qualifiers = "w360dp-h700dp-xxhdpi")
    fun againLight() = captureNew("new-task-again-light", "Call the venue")

    // @feature:tasks.add-again
    @Test
    @Config(qualifiers = "w360dp-h700dp-night-xxhdpi")
    fun againDark() = captureNew("new-task-again-dark", "Call the venue")

    // @feature:tasks.add-again
    @Test
    @Config(qualifiers = "w360dp-h700dp-xxhdpi")
    fun againEmpty() = captureNew("new-task-again-empty-light", "")
}
