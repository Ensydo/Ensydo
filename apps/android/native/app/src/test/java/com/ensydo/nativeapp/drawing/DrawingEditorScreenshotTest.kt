package com.ensydo.nativeapp.drawing

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.ui.AnimationsChoice
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.ViewerActions
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The drawing editor's bar around its page (the page itself: apps/web/e2e/drawing-page.spec.ts). */
// @feature:attachments.drawing
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h400dp-xxhdpi")
class DrawingEditorScreenshotTest {
    @Composable
    private fun frame(theme: String, state: DrawingSession.State, changed: Boolean = false, readOnly: Boolean = false) =
        EnsydoTheme(Appearance(theme = theme, animations = AnimationsChoice.Off)) {
            DrawingFrame(
                "Floor plan of the new flat with every room.excalidraw", state, changed, readOnly, onLeave = {},
                actions = ViewerActions({}, {}, onRemove = if (readOnly) null else ({})),
            ) { Box(Modifier.fillMaxSize().background(LocalColors.current.background)) }
        }

    @Test
    fun changed() = captureRoboImage("screenshots/drawing-editor.png") { frame("light", DrawingSession.State.Open, changed = true) }

    @Test
    fun toLookAtDark() = captureRoboImage("screenshots/drawing-editor-view-dark.png") { frame("dark", DrawingSession.State.Open, readOnly = true) }

    @Test
    fun loading() = captureRoboImage("screenshots/drawing-editor-loading.png") { frame("light", DrawingSession.State.Loading) }
}
