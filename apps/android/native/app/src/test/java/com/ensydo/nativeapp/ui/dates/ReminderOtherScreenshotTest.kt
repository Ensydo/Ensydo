package com.ensydo.nativeapp.ui.dates

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The Reminders page's "Other…" wheel, open, on [reminderCard]: the start's (tomorrow 10:00, at a
 * time: amount and unit) and the deadline's (Dec 24, all day: day and time).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ReminderOtherScreenshotTest : NotesComposeTest() {
    /** 30 minutes before the start (15 minutes and on time are set). */
    private val timed = """{"timed":true,"days":[0,1,2,3,4,5,6,7,14],"units":[1,60,1440,10080],"most":60,
        "amount":30,"minutes":-30,"word":{"kind":"before","amount":30,"unit":"minute","time":null},
        "fires":{"date":"2026-12-18","time":"09:30","days":1,"word":"tomorrow"},"canAdd":true}"""

    /** The wheel's first stand: on the deadline's day at 9:00 (1 day before is set). */
    private val allDay = """{"timed":false,"days":[0,1,2,3,4,5,6,7,14],"units":[1,60,1440,10080],"most":60,
        "amount":15,"minutes":540,"word":{"kind":"sameDay","amount":0,"unit":"day","time":"09:00"},
        "fires":{"date":"2026-12-24","time":"09:00","days":7,"word":"date"},"canAdd":true}"""

    private fun capture(name: String, answer: String, deadline: Boolean = false) {
        rule.setContent {
            EnsydoTheme {
                val c = LocalColors.current
                val model = WhenModel.parse(JSONObject(reminderCard))
                Box(Modifier.fillMaxSize().background(c.background), contentAlignment = Alignment.BottomCenter) {
                    WhenContent(model, if (deadline) WhenPage.DeadlineReminders else WhenPage.Reminders, {}, {}, Modifier.background(c.popover), other = { _, _, _ -> OtherReminder.parse(answer) })
                }
            }
        }
        rule.onNodeWithTag(if (deadline) "reminder-custom-deadline" else "reminder-custom-start").performClick()
        rule.waitForIdle()
        rule.onRoot().captureRoboImage("screenshots/$name.png")
    }

    // @feature:reminders.set
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun timed() = capture("when-reminder-other-light", timed)

    // @feature:reminders.set
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun allDayDark() = capture("when-reminder-other-allday-dark", allDay, deadline = true)
}
