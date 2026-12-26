package com.ensydo.nativeapp.screens.calendar

import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.InputModeManager
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.pressKey
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.AnimationsChoice
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** A hardware keyboard's Page Up and Page Down in the calendar, and where its focus is after them (jtkRo0WY). */
@OptIn(ExperimentalTestApi::class, ExperimentalComposeUiApi::class)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CalendarPageKeysTest : NotesComposeTest() {
    private val run = CalendarDaysModel.parse(JSONObject(javaClass.getResource("/calendar-days.json")!!.readText()))
    private lateinit var keys: InputModeManager
    private lateinit var pager: PagerState

    private fun show(range: CalendarRange, daysOf: (String?) -> CalendarDaysModel = { run }) {
        rule.setContent {
            EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) {
                keys = LocalInputModeManager.current
                pager = rememberPagerState(initialPage = CALENDAR_CENTRE) { CALENDAR_PAGES }
                CalendarContent(
                    pager,
                    monthOf = { ScreenState.Ready(sampleMonth) },
                    range = range,
                    anchor = null,
                    onRange = {},
                    onAnchor = {},
                    now = { java.time.LocalTime.of(10, 0) },
                    daysOf = { ScreenState.Ready(daysOf(it)) },
                    layersOf = { ScreenState.Loading },
                    onLayers = {},
                    onDay = {},
                )
            }
        }
        rule.runOnUiThread { keys.requestInputMode(InputMode.Keyboard) }
        rule.waitForIdle()
    }

    private fun focused(): SemanticsNode? = rule.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.Focused, true)).fetchSemanticsNodes().firstOrNull()

    private fun press(key: Key) {
        rule.onRoot().performKeyInput { pressKey(key) }
        rule.waitForIdle()
    }

    /** How much of the hours is scrolled away above. */
    private fun hidden() = rule.onAllNodes(hasTestTag("calendar-hours") and inSight).fetchSemanticsNodes().first().let { it.boundsInRoot.top - it.positionInRoot.y }

    // @feature:keys.calendar
    @Test
    fun pageDownInTheMonthTakesTheFocusAlong() {
        show(CalendarRange.Month)
        rule.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsActions.RequestFocus) and SemanticsMatcher.keyIsDefined(SemanticsProperties.ContentDescription) and inSight and hasAnyAncestor(hasTestTag("calendar-month"))).onFirst().performSemanticsAction(SemanticsActions.RequestFocus)
        rule.waitForIdle()
        assertNotNull(focused())
        for ((key, page) in listOf(Key.PageDown to 1, Key.PageDown to 2, Key.PageUp to 1)) {
            press(key)
            assertEquals(CALENDAR_CENTRE + page, pager.currentPage)
            val at = focused()
            assertTrue("$key: ${at?.boundsInRoot}", at != null && at.boundsInRoot.width > 0f)
        }
    }

    // From the all-day row and from a task on the hours.
    // @feature:keys.calendar
    @Test
    fun pageDownInADayScrollsItsHours() {
        show(CalendarRange.Day)
        for (from in listOf("calendar-month-item", "calendar-block")) {
            rule.onAllNodes(hasTestTag(from) and inSight).onFirst().performSemanticsAction(SemanticsActions.RequestFocus)
            rule.waitForIdle()
            press(Key.PageUp)
            press(Key.PageUp)
            assertEquals(0f, hidden())
            press(Key.PageDown)
            assertTrue("$from: ${hidden()}", hidden() > 300f)
            press(Key.PageUp)
            assertEquals(0f, hidden())
            assertEquals(CALENDAR_CENTRE, pager.currentPage)
        }
    }

    // Else Enter would open a task of the day that's out of sight.
    // @feature:keys.calendar
    @Test
    fun anEmptyDayLeavesNothingFocusedOutOfSight() {
        val empty = run.copy(bars = emptyList(), days = run.days.map { it.copy(spans = emptyList(), untimed = emptyList(), blocks = emptyList()) })
        show(CalendarRange.Day) { from -> if (from == null) run else empty }
        rule.onAllNodes(hasTestTag("calendar-block") and inSight).onFirst().performSemanticsAction(SemanticsActions.RequestFocus)
        rule.waitForIdle()
        assertNotNull(focused())
        rule.runOnIdle { kotlinx.coroutines.runBlocking { pager.scrollToPage(CALENDAR_CENTRE + 1) } }
        rule.waitForIdle()
        val at = focused()
        assertTrue("${at?.boundsInRoot}", at == null || at.boundsInRoot.width > 0f)
    }
}
