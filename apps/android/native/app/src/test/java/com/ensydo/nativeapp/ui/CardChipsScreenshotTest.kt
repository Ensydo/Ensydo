package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.WhenChip
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The card's chips (`TaskDetailFooter.svelte` `chips`, phone) in their kinds: late, today and plain
 * dates, a start → deadline, Someday, "Due by", pinned, the priorities, tags and new comments.
 */
// @feature:tasks.open-details
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CardChipsScreenshotTest {
    private val tomorrow = DateFact("2026-12-16", "16:30", 1, "tomorrow")
    private val cases = listOf(
        CardFacts(
            whenChip = WhenChip(start = tomorrow, ends = "17:30", deadline = DateFact("2026-12-18", "09:00", 3, "weekday"), left = 3, repeat = true, bell = true),
            priority = 2,
            tags = listOf("home", "errands", "a tag with a name far too long to fit on the line it's on"),
            tagColors = mapOf("home" to "teal", "errands" to "orange", "a tag with a name far too long to fit on the line it's on" to "hue:280:soft"),
            comments = 3,
            unread = true,
        ),
        CardFacts(whenChip = WhenChip(start = DateFact("2026-12-15", "09:00", 0, "today")), tone = "now", pinned = true, priority = 1),
        CardFacts(whenChip = WhenChip(start = DateFact("2026-12-12", null, -3, "date"), lastDay = DateFact("2026-12-14", null, -1, "yesterday")), tone = "late", comments = 1),
        CardFacts(whenChip = WhenChip(someday = true, deadline = DateFact("2027-02-01", null, 48, "dateWithYear"))),
        CardFacts(whenChip = WhenChip(deadline = DateFact("2026-12-31", null, 16, "date"), dueBy = true), priority = 3),
    )

    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Column(
                Modifier.fillMaxWidth().background(LocalColors.current.taskCard).padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                cases.forEach { CardChips(it) }
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h400dp-xxhdpi")
    fun light() = capture("card-chips-light")

    @Test
    @Config(qualifiers = "w412dp-h400dp-night-xxhdpi")
    fun dark() = capture("card-chips-dark")

    /** Longer words and a bigger font: the When chip's parts wrap inside it, none is lost. */
    @Test
    @Config(qualifiers = "de-w412dp-h560dp-xxhdpi", fontScale = 1.3f)
    fun germanLarge() = capture("card-chips-de-large")
}
