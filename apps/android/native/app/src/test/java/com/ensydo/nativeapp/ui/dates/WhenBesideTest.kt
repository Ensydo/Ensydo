package com.ensydo.nativeapp.ui.dates

import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.test.espresso.Espresso
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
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
}
