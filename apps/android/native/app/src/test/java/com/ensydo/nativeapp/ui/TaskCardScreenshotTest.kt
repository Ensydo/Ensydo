package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.NotesCore
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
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
    private val task = TaskRow("t1", "Write the report", done = false, listId = "list")
    // The core's rows of the sample note (`markdown_open` of notes-sample.md), as the notes editor's screenshots use them.
    private val note = javaClass.getResource("/notes-sample.md")!!.readText()
    private val core = object : NotesCore {
        private val rows = javaClass.getResource("/notes-sample.json")!!.readText()
        override fun open(markdown: String) = rows
        override fun edit(doc: String, caret: String, edit: String) = error("a screenshot edits nothing")
    }

    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                TaskCardOverlay(
                    req = CardRequest(task, CardOrigin.None),
                    listName = "Inbox",
                    inInbox = true,
                    rowRect = { null },
                    onSave = {},
                    onRename = { _, _ -> },
                    body = note,
                    notesCore = core,
                    links = com.ensydo.nativeapp.notes.sampleLinks,
                    onDone = {},
                    onCheckOff = {},
                    onUncheck = {},
                )
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h700dp-xxhdpi")
    fun light() = capture("task-card-light")

    @Test
    @Config(qualifiers = "w412dp-h700dp-night-xxhdpi")
    fun dark() = capture("task-card-dark")
}
