package com.ensydo.nativeapp.screens.routines

import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.test.espresso.Espresso
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.HeldSheet
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.shadows.ShadowDialog

/** An amount typed in a routine's Add sheet: Done and a tap beside the sheet count it; back, a swipe down and Skip drop it. */
// @feature:habits.check-in
class RoutineAmountTypedTest : NotesComposeTest() {
    private val sent = mutableListOf<String>()
    private var sheet by mutableStateOf<DaySheet?>(DaySheet.Add)

    private fun typed(day: RoutineDayModel = sampleDay) {
        rule.setContent {
            EnsydoTheme {
                HeldSheet(sheet, onDismiss = { sheet = null }) { s ->
                    RoutineDaySheet(s, ScreenState.Ready(day), { tap -> sent += JSONObject(tap().toString()).let { "${it["tap"]} ${it.opt("count") ?: ""}".trim() } }) { sheet = null }
                }
            }
        }
        rule.waitForIdle()
        rule.onNodeWithTag("routine-amount-field").performClick()
        rule.onNodeWithTag("routine-amount-field").performTextReplacement("12")
        rule.onNodeWithTag("routine-amount-field").assertIsFocused()
        rule.waitForIdle()
    }

    /** Through the window, as the system sends it. */
    private fun tapBeside() {
        rule.runOnUiThread {
            val decor: View = ShadowDialog.getLatestDialog().window!!.decorView
            val at = SystemClock.uptimeMillis()
            for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
                val e = MotionEvent.obtain(at, at + 20, action, 200f, 60f, 0)
                decor.dispatchTouchEvent(e)
                e.recycle()
            }
        }
        rule.waitForIdle()
    }

    private fun sentAndClosed(vararg taps: String) = assertEquals(taps.toList() to null, sent.toList() to sheet)

    @Test
    fun aTapBesideTheSheetCountsIt() {
        typed()
        tapBeside()
        sentAndClosed("set 12")
    }

    @Test
    fun doneCountsItOnce() {
        typed()
        rule.onNodeWithTag("sheet-done").performClick()
        rule.waitForIdle()
        sentAndClosed("set 12")
    }

    @Test
    fun backDropsIt() {
        typed()
        Espresso.pressBack()
        rule.waitForIdle()
        sentAndClosed()
    }

    @Test
    fun aSwipeDownDropsIt() {
        typed()
        rule.onNodeWithTag("routine-ask-title").performTouchInput { swipeDown(endY = 900f) }
        rule.waitForIdle()
        sentAndClosed()
    }

    // @feature:habits.skip
    @Test
    fun skippingTheDayDropsIt() {
        // (A day with nothing on it yet: skipped, its amount stays 0.)
        typed(sampleDay.copy(amount = 0.0))
        rule.onNodeWithTag("routine-skip-day").performClick()
        rule.onNodeWithTag("sheet-done").performClick()
        rule.waitForIdle()
        sentAndClosed("skipDay")
    }
}
