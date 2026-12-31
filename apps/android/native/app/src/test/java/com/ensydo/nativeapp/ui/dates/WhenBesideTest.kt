package com.ensydo.nativeapp.ui.dates

import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.unit.dp
import androidx.test.espresso.Espresso
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.SheetNav
import com.ensydo.nativeapp.ui.SheetPages
import kotlinx.coroutines.awaitCancellation
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog

/** What closes the When sheet with a date typed and not set yet: a tap beside it sets it, a swipe down and back don't (cCs95fCa). */
// @feature:tasks.date-picker-type
@Config(qualifiers = "w412dp-h915dp-mdpi")
class WhenBesideTest : NotesComposeTest() {
    private val sent = mutableListOf<WhenEdit>()
    private val someday = WhenReading.parse("""{"someday":true,"start":null,"evening":false,"repeat":null,"deadline":null,"left":null}""")
    private var open by mutableStateOf(true)

    private fun typed(words: String) {
        rule.setContent {
            EnsydoTheme {
                WhenSheet(WhenModel.parse(JSONObject(emptyCard)), open, WhenPage.Main, { sent += it }, { open = false }, read = { if (it == "slow") awaitCancellation() else if (it == "some") someday else null })
            }
        }
        rule.waitForIdle()
        rule.onNodeWithTag("when-type").performTextInput(words)
        rule.waitForIdle()
    }

    /** Through the window, as the system sends it. */
    private fun touch(y: Float, end: Int = MotionEvent.ACTION_UP) {
        rule.runOnUiThread {
            val decor: View = ShadowDialog.getLatestDialog().window!!.decorView
            val at = SystemClock.uptimeMillis()
            fun send(action: Int, y: Float) = MotionEvent.obtain(at, at + 20, action, 200f, y, 0).let {
                decor.dispatchTouchEvent(it)
                it.recycle()
            }
            send(MotionEvent.ACTION_DOWN, y)
            send(end, y)
        }
        if (rule.mainClock.autoAdvance) rule.waitForIdle()
    }

    @Test
    fun aTapBesideItSetsIt() {
        typed("some")
        touch(60f)
        assertEquals(listOf<WhenEdit>(WhenEdit.Typed("some")) to false, sent to open)
    }

    @Test
    fun wordsThatAreNoDateGoWithIt() {
        typed("asdf")
        touch(60f)
        assertEquals(emptyList<WhenEdit>() to false, sent to open)
    }

    @Test
    fun aSwipeDownDropsIt() {
        typed("some")
        rule.onNodeWithTag("when-page").performTouchInput { swipeDown(endY = 900f) }
        rule.waitForIdle()
        assertEquals(emptyList<WhenEdit>() to false, sent to open)
    }

    /** Also as the gesture, whose finger starts beside the sheet before the system takes it. */
    @Test
    fun backDropsIt() {
        typed("some")
        touch(60f, end = MotionEvent.ACTION_CANCEL)
        assertEquals("still there", true, open)
        Espresso.pressBack()
        rule.waitForIdle()
        assertEquals(emptyList<WhenEdit>() to false, sent to open)
    }

    /** The core reads it again. */
    @Test
    fun whatIsNotReadYetGoesToTheCore() {
        typed("slow")
        touch(60f)
        assertEquals(listOf<WhenEdit>(WhenEdit.Typed("slow")) to false, sent to open)
    }

    /** The touch that sent it away says what happens to the date, not one while it's going. */
    @Test
    fun aTapWhileItGoesDownChangesNothing() {
        typed("some")
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("when-page").performTouchInput { swipeDown(endY = 900f) }
        rule.mainClock.advanceTimeBy(64)
        assertEquals("still going", true, open)
        touch(60f)
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals(emptyList<WhenEdit>() to false, sent to open)
    }

    private enum class P { Menu, When }

    /** In a task's menu: back to it drops the date, also when When is opened again while its page slides off. */
    @Test
    fun openedAgainFromTheMenuItsFieldIsEmpty() {
        var stack by mutableStateOf(listOf(P.Menu, P.When))
        val page = whenPages(WhenModel.parse(JSONObject(emptyCard)), WhenPage.Main, { sent += it }, read = { if (it == "some") someday else null })
        rule.setContent {
            EnsydoTheme {
                EnsydoSheet(open, { open = false }) {
                    SheetPages(stack, { stack = listOf(P.Menu) }) { p ->
                        if (p == P.When) page(SheetNav({ stack = listOf(P.Menu) }, { stack = listOf(P.Menu) }, { open = false })) else Box(Modifier.fillMaxWidth().height(300.dp))
                    }
                }
            }
        }
        rule.waitForIdle()
        rule.onNodeWithTag("when-type").performTextInput("some")
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        rule.runOnUiThread {
            stack = listOf(P.Menu)
            Snapshot.sendApplyNotifications()
        }
        rule.mainClock.advanceTimeBy(100)
        rule.onNodeWithTag("when-page").assertExists()
        rule.runOnUiThread { stack = listOf(P.Menu, P.When) }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        touch(60f)
        assertEquals(emptyList<WhenEdit>() to false, sent to open)
    }
}
