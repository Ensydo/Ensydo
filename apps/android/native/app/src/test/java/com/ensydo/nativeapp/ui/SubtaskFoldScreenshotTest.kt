package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.ListContent
import com.ensydo.nativeapp.screens.list.LocalFoldSubtasks
import com.ensydo.nativeapp.screens.list.foldList
import com.ensydo.nativeapp.ui.lucide.List
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A list's parents with subtasks (TaskRow.svelte's `subtask-count`), each with its arrow at the
 * row's end, in one column: Clean up's shown under it (the arrow down), Pack's folded away (the
 * arrow right), a checklist's ring on Groceries, which has neither, and a long title with a date
 * and an assignee that wraps before its arrow. Light and dark at 412 dp, and at 1.5× text.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SubtaskFoldScreenshotTest {
    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            CompositionLocalProvider(LocalFoldSubtasks provides { _: String -> }) {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    ListContent(
                        ScreenState.Ready(foldList(folded = false)),
                        emptySet(),
                        remember { Chrome() },
                        PageHead("Home", LucidePaths.List, LocalColors.current.foreground),
                        "route-list",
                        rememberLazyListState(),
                        {}, { _, _ -> }, {}, {}, {}, {}, {},
                    )
                }
            }
        }
    }

    // @feature:tasks.subtask-fold
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("subtask-fold-light")

    // @feature:tasks.subtask-fold
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("subtask-fold-dark")

    // @feature:tasks.subtask-fold
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun largeText() = capture("subtask-fold-large-light")
}
