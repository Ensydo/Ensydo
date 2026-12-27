package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.SettingsFrame
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Settings › Import from a file at the phone's 412 dp: a TickTick backup's preview (light, dark), and .ics files, two of which aren't. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FileImportScreenshotTest {
    private fun capture(name: String, body: @Composable () -> Unit) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            SettingsFrame {
                Column(Modifier.fillMaxWidth().background(LocalColors.current.background).padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) { body() }
            }
        }
    }

    private val found = FileFound(
        lists = listOf(
            FoundList("Plans", ListGlyph.Emoji("🗺️"), "Work", false, 3),
            FoundList("Groceries", null, "Work", true, 1),
            FoundList("Errands", ListGlyph.Emoji("🛒"), null, false, 12),
        ),
        tasks = 16,
        clashes = listOf(FileClash("folder:work", "Work", true, listOf(0, 1)), FileClash("errands", "Errands", false, listOf(2))),
        problems = emptyList(),
    )

    private val state = FileImportState(FileImporter.TICKTICK, found = found, choices = listOf(ListChoice.Keep, ListChoice.Archive, ListChoice.Keep), merge = setOf("errands"))

    @Composable
    private fun TickTick() = FileImportSection(FileImporter.TICKTICK, state, null, null, {}, { _, _ -> }, { _, _ -> }, {})

    // @feature:import.ticktick
    // @feature:import.merge-choice
    @Test
    @Config(qualifiers = "w412dp-h1300dp-xxhdpi")
    fun ticktickLight() = capture("import-file-ticktick-light") { TickTick() }

    // @feature:import.ticktick
    // @feature:import.merge-choice
    @Test
    @Config(qualifiers = "w412dp-h1300dp-night-xxhdpi")
    fun ticktickDark() = capture("import-file-ticktick-dark") { TickTick() }

    // @feature:import.ics
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun icsErrors() = capture("import-file-ics-light") {
        val ics = FileFound(
            lists = listOf(FoundList("Home", null, null, false, 4)),
            tasks = 4,
            clashes = emptyList(),
            problems = listOf(FileProblem("events.ics", true), FileProblem("notes.txt", false)),
        )
        FileImportSection(
            FileImporter.ICS,
            FileImportState(FileImporter.ICS, found = ics, choices = listOf(ListChoice.Keep)),
            null,
            null,
            {}, { _, _ -> }, { _, _ -> }, {},
        )
    }
}
