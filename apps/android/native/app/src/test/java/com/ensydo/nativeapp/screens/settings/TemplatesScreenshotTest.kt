package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.ListIcons
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Settings › Templates at the phone's 412 dp: three templates (light, dark), and none yet (light). */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TemplatesScreenshotTest {
    private fun capture(name: String, body: @Composable () -> Unit) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Column(Modifier.fillMaxWidth().background(LocalColors.current.background).padding(vertical = 8.dp)) { body() }
        }
    }

    private val templates = listOf(
        TemplateRow("x1", "Trip", ListGlyph.Lucide(ListIcons.byName.getValue("plane")), "lucide:plane", "blue", 12),
        TemplateRow("x2", "Weekly review", ListGlyph.Emoji("🗓️"), "emoji:🗓️", null, 1),
        TemplateRow("x3", "", null, null, "green", 0),
    )

    // @feature:settings.templates
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun templatesLight() = capture("templates-light") { TemplateSettingsSection(templates, noTemplateActions) }

    // @feature:settings.templates
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun templatesDark() = capture("templates-dark") { TemplateSettingsSection(templates, noTemplateActions) }

    // @feature:settings.templates
    @Test
    @Config(qualifiers = "w412dp-h400dp-xxhdpi")
    fun noTemplates() = capture("templates-empty-light") { TemplateSettingsSection(emptyList(), noTemplateActions) }
}

/** Settings › Templates' buttons doing nothing, for screenshots. */
internal val noTemplateActions = object : TemplateActions {
    override fun use(t: TemplateRow) = Unit
    override fun rename(id: String, name: String) = Unit
    override fun delete(id: String) = Unit
}
