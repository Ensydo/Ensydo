package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.testing.withActivity
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The sheets that only explain something: their sentences in full, in German at a large font too. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ExplainSheetsScreenshotTest {
    private val compose = composeRule()

    @get:Rule
    val chain = withActivity(compose)

    /** A sheet in its own window, over the page. */
    @OptIn(ExperimentalRoborazziApi::class)
    private fun onScreen(name: String, sheet: @Composable () -> Unit) {
        compose.setContent { EnsydoTheme { Box(Modifier.fillMaxSize().background(LocalColors.current.background)) { sheet() } } }
        compose.waitForIdle()
        captureScreenRoboImage("screenshots/$name.png")
    }

    // @feature:tasks.voice-add
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun voice() = onScreen("voice-explain-light") { VoiceExplain(true, VoiceInfo(VoiceWhere.Service, "Google"), {}, {}) }

    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi", fontScale = 1.5f)
    fun voiceInGermanLarge() = onScreen("voice-explain-de-dark-large") { VoiceExplain(true, VoiceInfo(VoiceWhere.Service, "Google"), {}, {}) }

    // @feature:tasks.add-hold-menu
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi")
    fun ask() = onScreen("ask-soon-de") { AskSoonSheet(true) {} }

    // @feature:keys.shortcuts-dialog
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun shortcuts() = onScreen("shortcuts-sheet-dark") { ShortcutsSheet(true, {}) }
}
