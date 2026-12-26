package com.ensydo.nativeapp.screens.list

import android.graphics.Canvas
import android.view.View
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.onNodeWithTag
import androidx.core.graphics.createBitmap
import androidx.core.graphics.get
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.List
import org.junit.Assert.assertEquals
import org.junit.Test

/** A task just added shows once the rows below it have made room for it, not on top of them (KJbfjQuW). */
class NewRowGapTest : NotesComposeTest() {
    private val part = sampleList.parts.first().let { it.copy(rows = it.rows.take(2)) }
    private var shown by mutableStateOf(sampleList.copy(parts = listOf(part)))

    private lateinit var view: View

    /** The new row, last in the list so that nothing else is drawn where it is: whether it shows, a moment after it came and at the end. */
    private fun comes(newest: String?): Pair<Boolean, Boolean> {
        val ui = Chrome().apply { if (newest != null) { adds.sent(); adds.ended(newest) } }
        rule.setContent {
            view = LocalView.current
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    ListContent(
                        ScreenState.Ready(shown), emptySet(), ui,
                        PageHead("Work", LucidePaths.List, LocalColors.current.foreground), "route-list", rememberLazyListState(),
                        {}, { _, _ -> }, {}, {}, {}, {}, {},
                    )
                }
            }
        }
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        rule.runOnUiThread { shown = shown.copy(parts = listOf(part.copy(rows = part.rows + PartRow(TaskRow("new", "Colours that worked", false, ""), 0)))) }
        await {
            rule.mainClock.advanceTimeByFrame()
            count("task-new") == 1
        }
        rule.mainClock.advanceTimeBy(EnsydoTokens.duration.move / 4L)
        val early = drawn()
        rule.mainClock.advanceTimeBy(EnsydoTokens.duration.move * 2L)
        return early to drawn()
    }

    private fun drawn(): Boolean {
        val at = rule.onNodeWithTag("task-new").fetchSemanticsNode().boundsInRoot
        val shot = createBitmap(view.width, view.height)
        rule.runOnUiThread { view.draw(Canvas(shot)) }
        val ground = shot[at.right.toInt() - 1, at.center.y.toInt()]
        return (at.top.toInt() until at.bottom.toInt()).any { y -> (at.left.toInt() until at.right.toInt()).any { x -> shot[x, y] != ground } }
    }

    // @feature:tasks.add
    @Test
    fun aTaskJustAddedWaitsForItsGap() = assertEquals(false to true, comes("new"))

    /** Any other row (synced in, unfolded) is there at once. */
    // @feature:tasks.add
    @Test
    fun anotherRowIsThereAtOnce() = assertEquals(true to true, comes("n1"))
}
