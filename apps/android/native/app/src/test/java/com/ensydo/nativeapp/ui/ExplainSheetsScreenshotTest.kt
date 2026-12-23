package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The sheets that only explain something: their sentences in full, in German at a large font too. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ExplainSheetsScreenshotTest {
    private fun capture(name: String, body: @Composable ColumnScope.() -> Unit) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme { Column(Modifier.fillMaxWidth().background(LocalColors.current.popover)) { body() } }
    }

    // @feature:tasks.voice-add
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun voice() = capture("voice-explain-light") { VoiceExplainBody(VoiceInfo(VoiceWhere.Service, "Google"), {}, {}) }

    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi", fontScale = 1.5f)
    fun voiceInGermanLarge() = capture("voice-explain-de-dark-large") { VoiceExplainBody(VoiceInfo(VoiceWhere.Service, "Google"), {}, {}) }

    // @feature:tasks.add-hold-menu
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi")
    fun ask() = capture("ask-soon-de") { AskSoonBody() }
}
