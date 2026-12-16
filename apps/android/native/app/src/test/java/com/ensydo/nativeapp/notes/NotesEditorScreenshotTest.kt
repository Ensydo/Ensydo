package com.ensydo.nativeapp.notes

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The editor at the phone's 412 dp, light and dark, on the rows the core makes of the sample note
 * (src/test/resources/notes-sample.json: `markdown_open` of notes-sample.md), against the recorded
 * images in app/screenshots (`./gradlew :app:recordRoborazziRelease` records them anew).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class NotesEditorScreenshotTest {
    private val model = NotesModel.parseOpen(
        javaClass.getResource("/notes-sample.json")!!.readText(),
        javaClass.getResource("/notes-sample.md")!!.readText(),
    )

    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.taskCard).padding(16.dp)) {
                NotesEditorContent(model, { true }, { _, _, _ -> })
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h520dp-xxhdpi")
    fun light() = capture("notes-editor-light")

    @Test
    @Config(qualifiers = "w412dp-h520dp-night-xxhdpi")
    fun dark() = capture("notes-editor-dark")
}
