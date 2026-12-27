package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.LayoutDirection
import com.ensydo.nativeapp.core.UndoToast
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.today.TodayContent
import com.ensydo.nativeapp.screens.today.sampleToday
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.robolectric.annotation.Config

/** The undo message in the +'s row, on Today (xCgmsmQJ). */
class UndoToastScreenshotTest : NotesComposeTest() {
    private val trashed = UndoToast(7, "trashed", 1)
    private val moved = UndoToast(7, "moved", 1, list = "Garden and balcony", to = "l2", task = "t9")

    private fun capture(name: String, toast: UndoToast, dir: LayoutDirection = LayoutDirection.Ltr) {
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalBarShape provides BarShape.Five, LocalPageSearch provides {}, LocalMotion provides Motion(reduced = true), LocalLayoutDirection provides dir) {
                    Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                        val scope = rememberCoroutineScope()
                        val ui = remember { Chrome() }
                        TodayContent(ScreenState.Ready(sampleToday), ui, rememberLazyListState(), {}, { _, _ -> }, now = 0)
                        BarLayer(
                            ui = ui,
                            cards = remember { BarCardState(scope) },
                            current = 1,
                            barAlpha = 1f,
                            barSink = 0f,
                            onPlace = { _, _ -> },
                            onSearchAgain = {},
                            onNewTask = {},
                            onHoldPick = {},
                            browse = {},
                            search = {},
                            places = BarTrial.PLACES,
                            fixed = true,
                        )
                        UndoHost(toast, onUndo = {}, onGone = {}, ui = ui)
                    }
                }
            }
        }
        rule.waitForIdle()
        rule.onRoot().captureRoboImage("screenshots/$name.png")
    }

    // @feature:tasks.undo
    @Test
    @Config(qualifiers = "w412dp-h600dp-xxhdpi")
    fun light() = capture("undo-toast-light", trashed)

    // @feature:tasks.undo
    @Test
    @Config(qualifiers = "w412dp-h600dp-night-xxhdpi")
    fun dark() = capture("undo-toast-dark", trashed)

    // @feature:tasks.undo
    @Test
    @Config(qualifiers = "w412dp-h600dp-xxhdpi")
    fun twoButtons() = capture("undo-toast-two-buttons", moved)

    // @feature:tasks.undo
    @Test
    @Config(qualifiers = "w412dp-h600dp-xxhdpi")
    fun rightToLeft() = capture("undo-toast-rtl", trashed, LayoutDirection.Rtl)

    // @feature:tasks.undo
    @Test
    @Config(qualifiers = "de-w360dp-h740dp-xxhdpi", fontScale = 2f)
    fun largeText() = capture("undo-toast-large-text", moved)
}
