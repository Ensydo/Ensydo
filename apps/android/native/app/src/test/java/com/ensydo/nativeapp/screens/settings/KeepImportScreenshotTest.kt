package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.SettingsFrame
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Settings › Import › Google Keep at the phone's 412 dp: what's found and what stays out (light, dark, large text), and once it's in. */
// @feature:import.google-keep
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class KeepImportScreenshotTest {
    private val found = KeepFound(
        notes = 38, checklists = 12, archived = 9, labels = 6, pictures = 17, files = 2,
        left = listOf(
            KeepLeft("trashed", 4, listOf("Old address", "Packing list", "Parcel")),
            KeepLeft("colours", 11, emptyList()),
            KeepLeft("reminders", 3, listOf("Water the plants", "Dentist", "Call Mia")),
        ),
    )

    private fun capture(name: String, state: KeepState, ended: ImportEnded? = null) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            SettingsFrame {
                Column(Modifier.fillMaxWidth().background(LocalColors.current.background).padding(vertical = 8.dp)) { KeepImportSection(state, null, ended, {}, {}, {}) }
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h1300dp-xxhdpi")
    fun foundLight() = capture("import-keep-light", KeepState(found = found))

    @Test
    @Config(qualifiers = "w412dp-h1300dp-night-xxhdpi")
    fun foundDark() = capture("import-keep-dark", KeepState(found = found))

    @Test
    @Config(qualifiers = "de-w412dp-h1900dp-xxhdpi", fontScale = 1.6f)
    fun largeText() = capture("import-keep-large-text", KeepState(found = found))

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun done() = capture("import-keep-done-light", KeepState(found = found, sent = true), ImportEnded(ImportRun.KEEP, 2, 50, null, "", coming = 19, list = "l1"))
}
