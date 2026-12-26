package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.DpRect
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.PhoneTouch
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalListDrop
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.QuickDrop
import com.ensydo.nativeapp.ui.QuickEdit
import com.ensydo.nativeapp.ui.lucide.List
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * A row dragged onto Quick edit (the web's `#aimQuick`): held on it, it opens; let go on an
 * option, that option is sent for the task and the list drops nothing.
 */
// A phone's window: on a smaller one the rows are where a drag scrolls the page.
@Config(qualifiers = "w412dp-h915dp-mdpi")
class QuickEditDragComposeTest : NotesComposeTest() {
    /** The core: Quick edit's options for any task. */
    private class Fake : ScreenSource {
        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String? = if (JSONObject(key).getString("screen") == "quickEdit") {
            """{"screen":"quickEdit","groups":[
              {"kind":"when","options":[{"id":"today","name":null,"current":false},{"id":"tomorrow","name":null,"current":false}]},
              {"kind":"priority","options":[{"id":"p3","name":null,"current":false},{"id":"p0","name":null,"current":true}]}
            ]}"""
        } else {
            null
        }

        override fun send(event: () -> JSONObject) {}
    }

    private val drops = mutableListOf<Pair<String, DropSlot>>()
    private val quicks = mutableListOf<Pair<String, String>>()
    private val ui = Chrome().also { it.listDrop.onQuick = { t, o -> quicks += t to o } }

    private fun show() = rule.setContent {
        PhoneTouch { EnsydoTheme {
            CompositionLocalProvider(LocalListDrop provides ui.listDrop) {
                Box(Modifier.fillMaxSize().testTag("screen").background(LocalColors.current.background)) {
                    ListContent(
                        ScreenState.Ready(sampleList),
                        emptySet(),
                        ui,
                        PageHead("Work", LucidePaths.List, LocalColors.current.foreground),
                        "route-list",
                        rememberLazyListState(),
                        {}, { _, _ -> }, {}, {}, {}, {}, {},
                        onDrop = { id, slot -> drops += id to slot },
                    )
                    QuickEdit(ui.listDrop, Fake())
                }
            }
        } }
    }

    private fun center(tag: String): Offset = with(rule.density) {
        val r: DpRect = rule.onNodeWithTag(tag).getUnclippedBoundsInRoot()
        Offset(((r.left + r.right) / 2).toPx(), ((r.top + r.bottom) / 2).toPx())
    }

    // @feature:tasks.quick-edit
    @Test
    fun aRowLetGoOnAnOptionSetsItAndDropsNothing() {
        show()
        rule.waitForIdle()
        rule.onNodeWithTag("task-n1").performTouchInput {
            down(Offset(300f, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, 30f))
        }
        rule.waitForIdle()
        // Quick edit shows while the row is dragged; the finger rests on it and it opens.
        val pill = center("quick-edit")
        rule.onNodeWithTag("screen").performTouchInput { moveTo(pill) }
        rule.waitForIdle()
        assertEquals(QuickDrop.State.Hover, ui.listDrop.quick.state)
        rule.mainClock.advanceTimeBy(QuickDrop.HOLD_MS + 100)
        rule.waitForIdle()
        assertEquals(QuickDrop.State.Open, ui.listDrop.quick.state)
        val p3 = center("quick-p3")
        rule.onNodeWithTag("screen").performTouchInput {
            moveTo(p3)
            moveTo(p3 + Offset(2f, 0f))
        }
        rule.waitForIdle()
        assertEquals("p3", ui.listDrop.quick.target)
        rule.onNodeWithTag("screen").performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(listOf("n1" to "p3"), quicks)
        assertTrue("the list dropped nothing: $drops", drops.isEmpty())
        rule.onNodeWithTag("quick-edit").assertDoesNotExist()
    }

    /** The window got shorter (a fold, split screen): the bar's place is still the taller one's for a moment, below this one. */
    // @feature:tasks.quick-edit
    @Test
    fun aWindowShorterThanTheBarsOldPlaceDoesNotCrash() {
        ui.listDrop.bulkTop = 1500f
        show()
        rule.waitForIdle()
        rule.onNodeWithTag("task-n1").assertExists()
    }

    /** Let go on Quick edit before it opens: nothing is set and the list drops nothing. */
    // @feature:tasks.quick-edit
    @Test
    fun letGoOnTheClosedPillNothingChanges() {
        show()
        rule.waitForIdle()
        rule.onNodeWithTag("task-n1").performTouchInput {
            down(Offset(300f, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, 30f))
        }
        rule.waitForIdle()
        val pill = center("quick-edit")
        rule.onNodeWithTag("screen").performTouchInput {
            moveTo(pill)
            up()
        }
        rule.waitForIdle()
        assertTrue(quicks.isEmpty())
        assertTrue("the list dropped nothing: $drops", drops.isEmpty())
    }
}
