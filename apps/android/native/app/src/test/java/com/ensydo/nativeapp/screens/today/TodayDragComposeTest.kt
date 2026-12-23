package com.ensydo.nativeapp.screens.today

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.PhoneTouch
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalListDrop
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** A row dragged on Today (tasks.drag-reorder): held, the empty groups show; let go under a heading, it drops there. */
// A phone's window: on a smaller one the rows are where a drag scrolls the page.
@Config(qualifiers = "w412dp-h915dp-mdpi")
class TodayDragComposeTest : NotesComposeTest() {
    private val drops = mutableListOf<Pair<String, String>>()

    private fun row(id: String, list: String, done: Boolean = false, parent: String? = null) =
        """{"id":"$id","listId":"$list","listName":"L","kind":"task","title":"Task $id","done":$done,"cancelled":false,""" +
            """"hasNotes":false,"priority":0,"pinned":false,"start":null,"deadline":null,"parent":${parent?.let { "\"$it\"" }}}"""

    /** View options with completed tasks in their section, so the completed row shows. */
    private val SECTION_OPTIONS = """{"group":"list","sort":"due","dir":"asc","dirApplies":true,"doneMode":"section","groupings":["none","list","due","priority","tag"],""" +
        """"sortings":["manual","due","priority","title","changed"],"lines":2,"lineChoices":[1,2,3,4,0],"notes":false,""" +
        """"view":{"group":"list","sort":"due","dir":"asc"},"changed":[],"columnWidth":288}"""

    private fun model(more: String = "") = TodayModel.parse(
        JSONObject(
            """{"today":"2026-12-16","options":$SECTION_OPTIONS,"pinned":[],"overdue":[${row("o", "w")}],""" +
                """"groups":[{"key":{"kind":"list","id":"w"},"list":{"listId":"w","name":"Work","inbox":false},"rows":[${row("a", "w")}$more],"drop":{"list":"w"}}],""" +
                """"evening":[],"done":[${row("d", "w", true)}],"routines":[],""" +
                """"empty":[{"list":null,"drop":"evening","before":2}]}""",
        ),
    )

    private val ui = Chrome()

    private fun show(model: TodayModel = model()) = rule.setContent {
        PhoneTouch { EnsydoTheme {
            CompositionLocalProvider(LocalListDrop provides ui.listDrop) {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    TodayContent(
                        ScreenState.Ready(model),
                        ui,
                        rememberLazyListState(),
                        {}, { _, _ -> },
                        onDrop = { id, to -> drops += id to to.toString() },
                    )
                }
            }
        } }
    }

    // @feature:tasks.drag-reorder
    @Test
    fun anOverdueRowHeldShowsThisEveningAndDropsUnderAHeading() {
        show()
        rule.waitForIdle()
        rule.onNodeWithTag("section-evening").assertDoesNotExist()
        rule.onNodeWithTag("task-o").performTouchInput {
            down(Offset(300f, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, 60f))
            moveBy(Offset(0f, 60f))
        }
        rule.waitForIdle()
        // Held, This Evening shows though it has no tasks.
        rule.onNodeWithTag("section-evening").assertExists()
        rule.onNodeWithTag("task-o").performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(1, drops.size)
        assertEquals("o", drops[0].first)
        assertTrue(drops[0].second, drops[0].second in listOf("""{"list":"w"}""", "evening"))
        rule.onNodeWithTag("section-evening").assertDoesNotExist()
    }

    // @feature:tasks.drag-reorder
    @Test
    fun aCompletedRowDoesNotLift() {
        show()
        rule.onNodeWithTag("task-d").performTouchInput {
            down(Offset(300f, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, -120f))
            up()
        }
        rule.waitForIdle()
        assertTrue(drops.isEmpty())
    }

    /** A subtask with a row of its own takes no other selected task along onto Browse or Quick edit (the web's `#withOthers`). */
    // @feature:tasks.move
    @Test
    fun aSubtaskHeldGoesAlone() {
        show(model("," + row("sub", "w", parent = "x")))
        for ((id, alone) in listOf("sub" to true, "a" to false)) {
            rule.onNodeWithTag("task-$id").performTouchInput {
                down(Offset(300f, 20f))
                advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
                moveBy(Offset(0f, 4f))
            }
            rule.waitForIdle()
            assertEquals(id, alone, ui.listDrop.alone)
            rule.onNodeWithTag("task-$id").performTouchInput { up() }
            rule.waitForIdle()
        }
    }
}
