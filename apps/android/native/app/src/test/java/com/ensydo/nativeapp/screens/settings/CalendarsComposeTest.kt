package com.ensydo.nativeapp.screens.settings

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.ColorChoice
import com.ensydo.nativeapp.ui.ColorPanel
import com.ensydo.nativeapp.ui.ColorPick
import com.ensydo.nativeapp.ui.ColorPicker
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

/** Settings › Calendars draws the core's screen and sends what a tap does: add, a setting, remove. */
class CalendarsComposeTest : NotesComposeTest() {
    /** The core: the calendars sample its test wrote, without a check until a link is tried (every one is refused). */
    private class Fake : ScreenSource {
        val sent = CopyOnWriteArrayList<JSONObject>()
        private val sample = javaClass.getResource("/calendars-settings.json")!!.readText()
        private val changes = CopyOnWriteArrayList<() -> Unit>()

        @Volatile
        private var check: JSONObject? = null

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            changes += onChange
            onChange()
            return AutoCloseable { changes.remove(onChange) }
        }

        override fun read(key: String): String? =
            if (JSONObject(key).getString("screen") == "calendars") JSONObject(sample).put("check", check ?: JSONObject.NULL).toString() else null

        override fun send(event: () -> JSONObject) {
            val e = event()
            sent.add(e)
            when (e.optString("event")) {
                "tryCalendar" -> check = JSONObject().put("id", e.opt("id") ?: JSONObject.NULL).put("checking", false).put("error", "invalid_url").put("done", false)
                "forgetCalendarCheck" -> check = null
                else -> return
            }
            changes.forEach { it() }
        }
    }

    private val colors = object : ColorPicker {
        override suspend fun pick(color: String?, change: ColorPick?) = ColorChoice(color, ColorPanel(color == null, emptyList(), null))
    }

    private val removed = mutableListOf<String>()

    private fun open(): Fake {
        val screens = Fake()
        rule.setContent { EnsydoTheme { CalendarsScreen(CalendarsViewModel(screens), Chrome(), onBack = {}, onRemove = { removed.add(it) }, colors = colors) } }
        // The core's first frame, not just an idle UI.
        await { count("calendar-home") > 0 }
        return screens
    }

    private fun tap(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true).performClick()

    private fun shown(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    // @feature:calendars.add-ics
    @Test
    fun a_link_is_sent_to_the_core_to_check_and_add() {
        val screens = open()
        rule.onNodeWithTag("tasks").performScrollToNode(hasTestTag("calendars-add"))
        tap("calendars-add")
        await { shown("calendar-url") }
        rule.onNodeWithTag("calendar-url", useUnmergedTree = true).performTextInput("webcal://cal.example/new.ics")
        tap("calendar-add")
        await { screens.sent.isNotEmpty() }
        val e = screens.sent.last()
        assertEquals("tryCalendar", e.getString("event"))
        assertEquals("add", e.getString("then"))
        assertEquals("webcal://cal.example/new.ics", e.getString("url"))
        // The colour no calendar uses yet.
        assertEquals("red", e.getString("color"))
    }

    // @feature:calendars.manage
    @Test
    fun a_calendar_that_notifies_says_when_in_its_row() {
        open()
        // Home notifies 30 minutes before; Work, Off, says nothing more; the list shows one.
        await { shown("calendar-row-notify") }
        assertEquals(1, rule.onAllNodes(hasTestTag("calendar-row-notify"), useUnmergedTree = true).fetchSemanticsNodes().size)
        rule.onNodeWithTag("calendar-row-notify", useUnmergedTree = true).assertTextEquals("30 minutes before")
        // TalkBack reads the row as one: its name, how its fetching goes and when it notifies.
        rule.onNodeWithTag("calendar-home").assert(hasText("Family") and hasText("Updated", substring = true) and hasText("30 minutes before"))
    }

    // @feature:calendars.manage
    @Test
    fun changing_a_link_can_be_cancelled() {
        val screens = open()
        tap("calendar-home")
        await { shown("calendar-link") }
        rule.onNodeWithTag("calendar-link", useUnmergedTree = true).performScrollTo().performClick()
        await { shown("calendar-link-input") }
        rule.onNodeWithTag("calendar-link-input", useUnmergedTree = true).performTextReplacement("not a link")
        rule.onNodeWithTag("calendar-link-save", useUnmergedTree = true).performScrollTo().performClick()
        // The core refuses it: its error shows under the field.
        await { shown("calendar-check-error") }
        rule.onNodeWithTag("calendar-link-cancel", useUnmergedTree = true).performScrollTo().performClick()
        // The saved link again, and the tried one's error is gone, opened again too.
        await { shown("calendar-link") && !shown("calendar-link-input") }
        await { screens.sent.any { it.optString("event") == "forgetCalendarCheck" } }
        rule.onNodeWithTag("calendar-link", useUnmergedTree = true).performScrollTo().performClick()
        await { shown("calendar-link-input") }
        assertFalse(shown("calendar-check-error"))
    }

    // @feature:calendars.manage
    @Test
    fun a_calendar_is_hidden_and_removed_from_its_sheet() {
        val screens = open()
        tap("calendar-home")
        await { shown("calendar-show") }
        tap("calendar-show")
        await { screens.sent.any { it.optString("event") == "update" } }
        val e = screens.sent.first { it.optString("event") == "update" }
        assertEquals("calendar", e.getString("feature"))
        assertEquals("home", e.getString("id"))
        assertEquals(true, e.getJSONObject("changes").getBoolean("hidden"))
        assertFalse(e.getJSONObject("changes").has("name"))
        // The name is saved on the keyboard's Done, as the web saves on Enter.
        rule.onNodeWithTag("calendar-name", useUnmergedTree = true).performTextReplacement(" Home and family ")
        rule.onNodeWithTag("calendar-name", useUnmergedTree = true).performImeAction()
        await { screens.sent.any { it.optJSONObject("changes")?.has("name") == true } }
        assertEquals("Home and family", screens.sent.last().getJSONObject("changes").getString("name"))
        rule.onNodeWithTag("calendar-remove", useUnmergedTree = true).performScrollTo().performClick()
        await { removed.isNotEmpty() }
        assertEquals(listOf("home"), removed)
    }

    // @feature:calendars.notifications
    @Test
    fun a_calendars_notifications_are_picked_from_its_sheet() {
        val screens = open()
        tap("calendar-home")
        // Home notifies 30 minutes before: the all-day switch shows with its time.
        await { shown("calendar-notify") && shown("calendar-notify-all-day") }
        tap("calendar-notify")
        await { shown("calendar-notify-0") }
        tap("calendar-notify-0")
        await { screens.sent.any { it.optJSONObject("changes")?.has("notify") == true } }
        val e = screens.sent.first { it.optJSONObject("changes")?.has("notify") == true }
        assertEquals("update", e.getString("event"))
        assertEquals("home", e.getString("id"))
        assertEquals("0", e.getJSONObject("changes").getString("notify"))
        tap("calendar-notify-all-day")
        await { screens.sent.any { it.optJSONObject("changes")?.has("notifyAllDay") == true } }
        assertEquals(false, screens.sent.last().getJSONObject("changes").getBoolean("notifyAllDay"))
    }

    // @feature:calendar.plan-hours
    @Test
    fun planning_hours_are_set_per_weekday() {
        val set = mutableListOf<List<PlanDay?>>()
        // Monday first; Saturday off.
        val hours = PlanHours.DEFAULT.mapIndexed { i, d -> if (i == 6) null else d }
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalSynced provides SettingsModel(weekStart = "mon", planHours = hours)) {
                    CalendarsScreen(CalendarsViewModel(Fake()), Chrome(), onBack = {}, onRemove = {}, colors = colors, onPlanHours = { set.add(it) })
                }
            }
        }
        await { count("calendar-home") > 0 }
        rule.onNodeWithTag("tasks").performScrollToNode(hasTestTag("plan-day-0"))
        // Monday comes first; Saturday has no times.
        assertEquals(0, count("plan-hours-from-6"))
        rule.onNodeWithTag("plan-hours-from-1", useUnmergedTree = true).performScrollTo().performClick()
        await { shown("plan-hours-from-1-09:30") }
        // Nothing at or after its end is offered as its start.
        assertEquals(0, count("plan-hours-from-1-21:00"))
        rule.onNodeWithTag("plan-hours-from-1-09:30", useUnmergedTree = true).performScrollTo().performClick()
        await { set.isNotEmpty() }
        assertEquals(PlanDay("09:30", "21:00"), set.last()[1])
        assertEquals(null, set.last()[6])
        rule.onNodeWithTag("plan-day-switch-6", useUnmergedTree = true).performScrollTo().performClick()
        await { set.size == 2 }
        assertEquals(PlanHours.DEFAULT_DAY, set.last()[6])
        // The day itself keeps the old start: the core's record is what changes it.
        assertEquals(PlanDay("08:00", "21:00"), set.last()[1])
    }
}
