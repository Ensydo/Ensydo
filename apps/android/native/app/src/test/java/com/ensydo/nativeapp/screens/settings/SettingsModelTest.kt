package com.ensydo.nativeapp.screens.settings

import com.ensydo.nativeapp.ui.dates.ReminderWord
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class SettingsModelTest {
    /** As the core writes it (screens/settings.rs `SettingsScreen`, camelCase, `prefs` with every preference). */
    // @feature:settings.swipe-actions
    // @feature:settings.formats
    // @feature:settings.diagnostics
    @Test
    fun readsTheSyncedPreferences() {
        val json = JSONObject(
            """{"screen":"settings","prefs":{"showCounts":false,"showProgress":true,"swipeRight":"delete","swipeLeft":"none",""" +
                """"notifyAssigned":true,"notifyComments":true,"notifyCompleted":true,"notifyAll":false,"notifyOwnDevices":true,""" +
                """"detailActions":["due"],"tips":false,"tipsSeen":{},"askReports":false,"alwaysReports":true,"lightBackground":"paper","darkBackground":"graphite"},""" +
                """"notify":{"reminders":[],"reminder":null,"nudges":[],"nudge":{"days":"off","time":null},"streaks":[],"streak":null},""" +
                """"reminderWords":{"choices":[],"picked":null},"detailOptions":[],"detailShown":["due","checklist"],""" +
                """"held":["showCounts","swipeRight"],"accent":"ensydo","timeFormat":"12","dateFormat":"ymd","weekStart":"mon",""" +
                """"swipeOptions":["select","delete","none"],""" +
                """"swipes":{"task":{"right":"delete","left":"none"},"note":{"right":"delete","left":"none"}},"tags":[],""" +
                """"sections":[{"id":"profile","group":null},{"id":"appearance","group":"app"}],""" +
                """"search":[{"section":"appearance","label":"settings_theme","words":"dark mode"}]}""",
        )
        assertEquals(
            SettingsModel(
                showCounts = false,
                showProgress = true,
                swipeRight = "delete",
                swipeLeft = "none",
                lightBackground = "paper",
                darkBackground = "graphite",
                swipeOptions = listOf("select", "delete", "none"),
                swipes = mapOf("task" to RowSwipe("delete", "none"), "note" to RowSwipe("delete", "none")),
                tips = false,
                askReports = false,
                alwaysReports = true,
                timeFormat = "12",
                dateFormat = "ymd",
                weekStart = "mon",
                sections = listOf(SettingsSection("profile", null), SettingsSection("appearance", "app")),
                search = listOf(SearchEntry("appearance", "settings_theme", "dark mode")),
            ),
            SettingsModel.parse(json),
        )
    }

    /** The detail actions' row: every one in order and the chosen ones (settings.rs `detailOptions`, `detailShown`); before the core says, its fallback. */
    // @feature:tasks.detail-actions
    @Test
    fun readsTheDetailActions() {
        val json = JSONObject(
            """{"prefs":{"showCounts":true,"showProgress":false,"swipeRight":"complete","swipeLeft":"select","notifyAssigned":true,""" +
                """"notifyComments":true,"notifyCompleted":true,"notifyAll":false,"notifyOwnDevices":true,"tips":true,"askReports":false,"alwaysReports":false,"lightBackground":"white","darkBackground":"ash"},""" +
                """"swipeOptions":[],"swipes":{},"sections":[],"search":[],""" +
                """"notify":{"reminders":[],"reminder":null,"nudges":[],"nudge":{"days":"off","time":null},"streaks":[],"streak":null},""" +
                """"reminderWords":{"choices":[],"picked":null},""" +
                """"detailOptions":["due","deadline","pin"],"detailShown":["deadline","pin"]}""",
        )
        val m = SettingsModel.parse(json)
        assertEquals(listOf("due", "deadline", "pin"), m.detailOptions)
        assertEquals(listOf("deadline", "pin"), m.detailShown)
        assertEquals(listOf("due", "checklist"), SettingsModel().detailShown)
    }

    /** Plan mode's hours as the record keeps them: seven days, Sunday first, a day off null. */
    // @feature:calendar.plan-hours
    @Test
    fun readsThePlanningHours() {
        val hours = """[{"from":"09:00","to":"17:30"},null,{"from":"08:00","to":"21:00"},{"from":"08:00","to":"21:00"},""" +
            """{"from":"08:00","to":"21:00"},{"from":"08:00","to":"21:00"},{"from":"00:00","to":"24:00"}]"""
        val days = PlanHours.parse(org.json.JSONArray(hours))
        assertEquals(PlanDay("09:00", "17:30"), days[0])
        assertEquals(null, days[1])
        assertEquals(PlanDay("00:00", "24:00"), days[6])
        // Written back as it was read.
        assertEquals(org.json.JSONArray(hours).toString(), PlanHours.toJson(days).toString())
        // Not seven days: the fallback.
        assertEquals(PlanHours.DEFAULT, PlanHours.parse(org.json.JSONArray("[]")))
        assertEquals(49, PlanHours.TIMES.size)
        assertEquals("24:00", PlanHours.TIMES.last())
    }

    /** Before the core has published: the core's fallbacks (settings.rs `fallbacks`). */
    // @feature:settings.theme
    @Test
    fun theDefaultsAreTheCoresFallbacks() {
        val m = SettingsModel()
        assertEquals(listOf(true, false), listOf(m.showCounts, m.showProgress))
        assertEquals(listOf("complete", "select", "white", "ash"), listOf(m.swipeRight, m.swipeLeft, m.lightBackground, m.darkBackground))
    }

    /** The notification switches and pickers, as the core writes them (settings.rs `notify`, `reminderWords`). */
    // @feature:settings.notifications
    @Test
    fun readsTheNotificationPickers() {
        val json = JSONObject(
            """{"prefs":{"showCounts":true,"showProgress":false,"swipeRight":"complete","swipeLeft":"select","notifyAssigned":false,""" +
                """"notifyComments":true,"notifyCompleted":false,"notifyAll":true,"notifyOwnDevices":false,"tips":true,"askReports":true,"alwaysReports":false,"lightBackground":"white","darkBackground":"ash"},""" +
                """"swipeOptions":[],"swipes":{},"sections":[],"search":[],""" +
                """"notify":{"reminders":[null,0,-60],"reminder":-45,"nudges":[{"days":"off","time":null},{"days":"weekdays","time":"07:00"}],""" +
                """"nudge":{"days":"daily","time":"06:15"},"streaks":[null,"12:00"],"streak":null},""" +
                """"reminderWords":{"choices":[null,{"kind":"onTime","amount":0,"unit":"minute","time":null},""" +
                """{"kind":"before","amount":1,"unit":"hour","time":null}],"picked":{"kind":"before","amount":45,"unit":"minute","time":null}},""" +
                """"detailOptions":[],"detailShown":[]}""",
        )
        val m = SettingsModel.parse(json)
        assertEquals(listOf(false, true, false, true, false), listOf(m.notifyAssigned, m.notifyComments, m.notifyCompleted, m.notifyAll, m.notifyOwnDevices))
        assertEquals(
            NotifyChoices(
                reminders = listOf(
                    ReminderChoice(null, null),
                    ReminderChoice(0, ReminderWord("onTime", 0, "minute", null)),
                    ReminderChoice(-60, ReminderWord("before", 1, "hour", null)),
                ),
                reminder = ReminderChoice(-45, ReminderWord("before", 45, "minute", null)),
                nudges = listOf(NudgeChoice("off", null), NudgeChoice("weekdays", "07:00")),
                nudge = NudgeChoice("daily", "06:15"),
                streaks = listOf(null, "12:00"),
                streak = null,
            ),
            m.notify,
        )
    }

    /** The core's `tags` on the settings screen; none sent: none. */
    // @feature:tags.settings
    @Test
    fun readsTheTags() {
        assertEquals(
            listOf(TagSetting("home", 2, "green", true)),
            parseTagSettings(JSONObject("""{"tags":[{"tag":"home","open":2.0,"color":"green","picked":true,"auto":"green"}]}""")),
        )
        assertEquals(emptyList<TagSetting>(), parseTagSettings(JSONObject("{}")))
    }
}
