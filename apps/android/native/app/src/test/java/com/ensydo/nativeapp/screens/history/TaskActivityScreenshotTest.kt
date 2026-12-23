package com.ensydo.nativeapp.screens.history

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.screens.search.Ago
import com.ensydo.nativeapp.screens.updates.FeedCard
import com.ensydo.nativeapp.screens.updates.FeedLine
import com.ensydo.nativeapp.screens.updates.LineWhen
import com.ensydo.nativeapp.screens.updates.Said
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** A task's own Activity sheet (TaskActivity.kt) at the phone's 412 dp, light and dark, against app/screenshots. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TaskActivityScreenshotTest {
    private fun capture(name: String, model: ActivityModel) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme { Column(Modifier.fillMaxWidth().background(LocalColors.current.popover)) { TaskActivityContent(model) {} } }
    }

    // @feature:tasks.activity
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun taskActivityLight() = capture("task-activity-light", sampleTaskActivity)

    // @feature:tasks.activity
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun taskActivityDark() = capture("task-activity-dark", sampleTaskActivity)

    private companion object {
        val me = CardAssignee("u1", "Chris", true, "amber", "C")
        val ana = CardAssignee("u2", "Ana Lima", false, "violet", "AL")
        val today = DateFact("2026-12-15", null, 0, "today")
        val earlier = DateFact("2026-12-12", null, -3)

        fun line(key: String, by: CardAssignee?, says: List<Said>, ago: Ago?, time: String, today: Boolean = true) =
            FeedLine(key, says.first().said, by, false, says, null, false, null, LineWhen(ago, today, time), says.sumOf { it.count })

        fun card(key: String, day: DateFact, first: Boolean, lines: List<FeedLine>) =
            FeedCard(key, "t1", day, first, null, null, "Paint the garden fence", false, lines, 0, 0)

        val sampleTaskActivity = ActivityModel(
            any = true, people = emptyList(), lists = emptyList(), kinds = emptyList(), filtering = false,
            cards = listOf(
                card("c1", today, true, listOf(line("e1", ana, listOf(Said("completed")), Ago(12, Ago.Unit.Minute), "11:48"))),
                card("c2", today, false, listOf(line("e2", me, listOf(Said("setDue"), Said("setTags", count = 2)), Ago(2, Ago.Unit.Hour), "10:00"))),
                card("c3", earlier, true, listOf(line("e3", me, listOf(Said("created")), null, "17:02", today = false))),
            ),
            more = false,
            empty = null,
        )
    }
}
