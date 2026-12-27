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
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Settings › Import at the phone's 412 dp: the sources, pasted text's preview (light, dark), and Todoist importing. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ImportScreenshotTest {
    private fun capture(name: String, body: @Composable () -> Unit) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            SettingsFrame {
                Column(Modifier.fillMaxWidth().background(LocalColors.current.background).padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) { body() }
            }
        }
    }

    private val text = "# Groceries\n- Milk\n  - Oat milk #shop !!\n## Later\n- [x] Bread tomorrow"

    private val preview = PastedPreview(
        title = "Groceries",
        count = 3,
        sections = 1,
        rows = listOf(
            PastedRow("Milk", 0, null, false, null, 0, true, null, emptyList(), 0),
            PastedRow("Oat milk", 1, null, false, null, 0, true, null, listOf("shop"), 2),
            PastedRow("Bread", 0, "Later", true, "2026-12-24", 1, true, null, emptyList(), 0),
        ),
        lists = listOf(ImportTarget("l1", "Home")),
    )

    // @feature:import.text
    @Test
    @Config(qualifiers = "w412dp-h400dp-xxhdpi")
    fun sources() = capture("import-sources-light") { ImportSources {} }

    // @feature:import.text
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun pastedLight() = capture("import-pasted-light") { PastedImportSection(text, preview, null, null, {}, { _, _, _ -> }) }

    // @feature:import.text
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun pastedDark() = capture("import-pasted-dark") { PastedImportSection(text, preview, null, null, {}, { _, _, _ -> }) }

    // @feature:import.todoist
    // @feature:import.progress
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun todoistImporting() = capture("import-todoist-light") {
        TodoistImportSection(false, null, TodoistFound(3, 8), ImportRunning(ImportViewModel.TODOIST, 3, 8), null, { _, _ -> }, {})
    }
}
