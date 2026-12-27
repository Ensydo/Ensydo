package com.ensydo.nativeapp.screens.upcoming

import org.junit.Assert.assertTrue
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import com.ensydo.nativeapp.notes.inSight
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.screens.calendar.SCHEDULE_GROUP
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.dayHint
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalDev
import com.ensydo.nativeapp.ui.PILL_GROWN
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Upcoming names the group under the pill there (C3b, 3KkysFsI): not the week's Schedule above the
 * groups, each group past it, and the row's menu jumps back to one.
 */
class UpcomingIslandComposeTest : NotesComposeTest() {
    private lateinit var state: LazyListState
    private val event = """{"key":"home/l","calendarId":"home","title":"Lunch","color":"green","free":false,"joinUrl":null,""" +
        """"allDay":false,"startMs":10,"endMs":20,"startDate":null,"lastDate":null,"beganBefore":false,"endsAfter":false,""" +
        """"past":false,"time":{"kind":"between","start":720,"end":780}}"""
    private val model = UpcomingModel.parse(
        JSONObject(
            """{"screen":"upcoming","today":"2026-12-16","count":30,"doneCount":0,"from":0,""" +
                """"events":{"days":[{"date":"2026-12-16","days":0,"chips":[],"rows":[$event]}],"count":1,"nextChangeAt":20},""" +
                """"parts":[{"head":{"group":{"key":{"kind":"pinned"},"listName":null}},"at":0,"rows":10,"open":10},""" +
                """{"head":{"day":{"kind":"later","date":null,"days":null}},"at":10,"rows":20,"open":20}],"items":[]}""",
        ),
    )

    private fun page() = rule.setContent {
        // The pill is the old header's (Off in Settings › Developer).
        CompositionLocalProvider(LocalDev provides DevState().with(DevSwitches.ListHeader, false)) { EnsydoTheme {
            state = rememberLazyListState()
            UpcomingContent(ScreenState.Ready(model), remember { Chrome() }, state, {}, { _, _ -> }, now = 0L)
        } }
    }

    /** Tomorrow's heading has its weekday, a later day's names it already (KffMuG5y). */
    // @feature:views.upcoming
    @Test
    fun tomorrows_date_names_its_weekday() {
        val hints = mutableListOf<String?>()
        rule.setContent {
            hints.clear()
            for ((date, days) in listOf("2026-12-17" to 1L, "2026-12-19" to 3L)) hints += dayHint(PartHead.Group("day", date, days, priority = 0, tag = null, listName = null))
        }
        rule.waitForIdle()
        assertEquals("Thu, Dec 17", hints[0])
        assertEquals(true, hints[1]?.startsWith("Dec 19"))
    }

    /** Item [index]'s top just above the grown pill's bottom. */
    private fun scrollTo(index: Int) {
        val line = with(rule.density) { (6.dp + PILL_GROWN).roundToPx() }
        rule.runOnIdle { runBlocking { state.scrollToItem(index, -(line - 2)) } }
        rule.waitForIdle()
    }

    /** What the pill's row says, null when it's folded away. */
    private fun said(): String? =
        rule.onAllNodes(hasTestTag("island-section"), useUnmergedTree = true).fetchSemanticsNodes()
            .firstNotNullOfOrNull { n -> n.config.firstOrNull { it.key.name == "ContentDescription" }?.value?.toString() }

    // @feature:views.jump-menu
    @Test
    fun the_pill_names_the_group_under_it_not_the_schedule_and_jumps_back() {
        page()
        rule.waitForIdle()
        val (pinned, later) = headStarts(model).map { it.first }
        // The Schedule's day, above the groups: no group.
        scrollTo(pinned - 2)
        assertEquals(null, said())
        scrollTo(pinned + 1)
        assertEquals(true, said()?.contains("Pinned"))
        scrollTo(later + 3)
        assertEquals(false, said()?.contains("Pinned") ?: true)
        val laterSaid = said()
        // The row's menu: back to Pinned, which starts the page (VlLMJCWB): the page's top, its heading in sight, the pill's row folded.
        rule.onNodeWithTag("island-section", useUnmergedTree = true).performClick()
        rule.onNodeWithTag("jump-section-${model.parts[0].key}", useUnmergedTree = true).performClick()
        rule.waitForIdle()
        assertEquals("at the page's top", false, state.canScrollBackward)
        assertEquals("its heading in sight", true, state.layoutInfo.visibleItemsInfo.any { it.index == pinned })
        assertEquals(null, said())
        assertEquals(true, laterSaid != null)
    }

    // The round button's menu goes to the Schedule too: after the groups (6zRmgfRH), at the page's end,
    // so its heading comes into sight (the list's end keeps it from the top, as a last section's).
    // @feature:views.jump-menu
    @Test
    fun the_buttons_menu_goes_to_the_schedule_and_to_the_groups() {
        page()
        rule.waitForIdle()
        val later = headStarts(model).last()
        rule.onNodeWithTag("jump-menu-button").performClick()
        rule.onNodeWithTag("jump-section-${later.second}").performClick()
        rule.waitForIdle()
        assertEquals(true, said()?.contains("Pinned") == false)
        rule.onNodeWithTag("jump-menu-button").performClick()
        // The menu's last section, as on the page.
        val order = rule.onAllNodes(SemanticsMatcher("a jump menu section") { n ->
            n.config.getOrNull(SemanticsProperties.TestTag)?.startsWith("jump-section-") == true
        }).fetchSemanticsNodes().sortedBy { it.boundsInRoot.top }.map { it.config[SemanticsProperties.TestTag] }
        assertEquals("jump-section-$SCHEDULE_GROUP", order.last())
        assertTrue("$order", order.size == headStarts(model).size + 1)
        rule.onNodeWithTag("jump-section-$SCHEDULE_GROUP").performClick()
        rule.waitForIdle()
        rule.onNode(hasTestTag("section-schedule") and inSight).assertExists()
    }
}
