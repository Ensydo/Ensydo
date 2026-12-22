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
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import com.ensydo.nativeapp.notes.awaitNotes
import com.github.takahirom.roborazzi.captureRoboImage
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
    private val compose = createComposeRule()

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
                        placeMenu = if (section == null) null else { _, _, _ -> },
                        rowRect = { null },
                        onSave = {},
                        onRename = { _, _ -> },
                        body = body,
                        notesCore = core,
                        links = com.ensydo.nativeapp.notes.sampleLinks,
                        facts = facts,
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

    /** Where it is: its list with a calm ⌄, its section small under it (docs/design.md, "An open task's place and band"). */
    // @feature:tasks.move
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun placeLight() = capture("task-card-place-light", trip, body = null, facts = tripFacts, section = "Weekend")
}
