package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.Progress
import com.ensydo.nativeapp.RowWhen
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.ListContent
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.list.ListOptions
import com.ensydo.nativeapp.screens.list.ListPart
import com.ensydo.nativeapp.screens.list.PartRow
import com.ensydo.nativeapp.ui.lucide.Inbox
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Rows with their details (dates, deadline, priority, tags, progress, marks) on the Inbox, light and dark at 412 dp. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TaskRowScreenshotTest {
    private fun capture(name: String, selection: RowSelection = RowSelection()) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            CompositionLocalProvider(LocalRowSelection provides selection) {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                ListContent(
                    ScreenState.Ready(sampleRowsList),
                    emptySet(),
                    remember { Chrome() },
                    PageHead("Inbox", LucidePaths.Inbox, LocalColors.current.foreground),
                    "route-list",
                    rememberLazyListState(),
                    {}, { _, _ -> }, {}, {}, {}, {}, {},
                )
            }
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("rows-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("rows-dark")

    /** At font size 1.5 the checkbox stays level with the title's first line, a subtask's too (gu2BJ9B8). */
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun largeText() = capture("rows-large-text-light")

    /** While selecting: each row's pick box in its check box's place, the picked ones filled (and their rows on the highlight). */
    private val selecting = RowSelection(setOf("t1", "t3"), toggle = {})

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun selectingLight() = capture("rows-selecting-light", selecting)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun selectingDark() = capture("rows-selecting-dark", selecting)
}

/** [sampleRows] as one unheaded part of the Inbox. */
private val sampleRowsList by lazy {
    ListModel(
        id = "inbox",
        name = "Inbox",
        options = ListOptions("none", "manual", "asc", DoneMode.Off, listOf("none"), listOf("manual")),
        parts = listOf(ListPart("none", null, (sampleRows + sampleNotes).map { PartRow(it, 0) }, (sampleRows + sampleNotes).count { !it.done })),
        doneCount = sampleRows.count { it.done },
    )
}

/** Notes: the page's mark in place of the box, a priority's colour on it. */
private val sampleNotes = listOf(
    TaskRow("n1", "Colours that worked", false, hasNotes = true, kind = "note"),
    TaskRow("n2", "The door code", false, priority = 3, kind = "note"),
)

/** One of each kind of detail, as the core's rows say them on 2026-12-16 (`when` and `tagColor` included). */
internal val sampleRows = listOf(
    TaskRow(
        "t1", "Call the dentist", false, start = DateFact("2026-12-16", "09:00", 0, "today"), reminds = true,
        `when` = start(DateFact("2026-12-16", "09:00", 0, "today"), "today", bell = true),
    ),
    TaskRow(
        "t2", "Send the invoice", false, priority = 3, deadline = DateFact("2026-12-18", null, 2, "weekday"),
        `when` = RowWhen(true, DateFact("2026-12-18", null, 2, "weekday"), "date", "plain", repeat = false, calendar = false, bell = false, left = 2),
    ),
    TaskRow(
        "t3", "Water the plants", false, start = DateFact("2026-12-17", null, 1, "tomorrow"), repeats = true,
        `when` = start(DateFact("2026-12-17", null, 1, "tomorrow"), "plain", repeat = true),
    ),
    TaskRow(
        "t4",
        "Plan the trip to Lisbon with the whole family over the long weekend",
        false,
        start = DateFact("2026-12-26", null, 10),
        tags = listOf("travel", "family"),
        tagColor = "orange",
        hasNotes = true,
        `when` = start(DateFact("2026-12-26", null, 10), "plain"),
    ),
    TaskRow(
        "t5", "Renew the passport", false, priority = 2, start = DateFact("2026-12-15", null, -1, "yesterday"),
        `when` = start(DateFact("2026-12-15", null, -1, "yesterday"), "late"),
    ),
    TaskRow("t6", "Review the release notes", false, progress = Progress(1, 3), assignee = "u2", who = CardAssignee("u2", "Bob Builder", false, "teal", "BB"), comments = 2),
    TaskRow("t7", "Buy milk", false),
    TaskRow("t8", "Morning run", true),
)

/** A start the row says in full, as the core sends it. */
private fun start(d: DateFact, tone: String, repeat: Boolean = false, bell: Boolean = false) =
    RowWhen(false, d, "date", tone, repeat = repeat, calendar = !repeat, bell = bell)
