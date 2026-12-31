package com.ensydo.nativeapp.screens.calendar

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.NoteMarker
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.NotesEditorContent
import com.ensydo.nativeapp.notes.NotesModel
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.routines.RoutineCard
import com.ensydo.nativeapp.screens.routines.RoutineRow
import com.ensydo.nativeapp.screens.routines.RoutinesView
import com.ensydo.nativeapp.screens.routines.sampleRoutines
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.screens.settings.SettingsModel
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.tap
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The calendar, the routines' days and a note's lines with TalkBack, a keyboard and 200 % text (Wsdk2Gf7). */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CalendarAccessibilityTest : NotesComposeTest() {
    private fun json(name: String) = JSONObject(javaClass.getResource("/$name")!!.readText())
    private val run = CalendarDaysModel.parse(json("calendar-days.json"))

    private fun under(n: SemanticsNode): List<SemanticsNode> = listOf(n) + n.children.flatMap(::under)

    private fun assertNamed() {
        val controls = rule.onAllNodes(isRoot()).fetchSemanticsNodes().flatMap(::under).filter { it.config.getOrNull(SemanticsActions.OnClick) != null }
        assertTrue(controls.isNotEmpty())
        val unnamed = controls.filter { n ->
            n.config.getOrNull(SemanticsProperties.Text).orEmpty().none { it.text.isNotBlank() } &&
                n.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty().none { it.isNotBlank() }
        }
        assertEquals(emptyList<String?>(), unnamed.map { it.config.getOrNull(SemanticsProperties.TestTag) })
    }

    private fun said(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().map { it.config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString().orEmpty() }

    private fun show(range: CalendarRange, opens: MutableList<TaskRow> = mutableListOf(), checks: MutableList<String> = mutableListOf(), synced: SettingsModel = SettingsModel(), run: CalendarDaysModel = this.run) {
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalSynced provides synced, LocalOpenTask provides { opens += it }, LocalCheckTask provides { id, _ -> checks += id }) {
                    when (range) {
                        CalendarRange.Schedule -> Schedule(run, 0.dp)
                        else -> CalendarContent(
                            androidx.compose.foundation.pager.rememberPagerState(initialPage = CALENDAR_CENTRE) { CALENDAR_PAGES },
                            monthOf = { ScreenState.Ready(sampleMonth) },
                            range = range,
                            anchor = null,
                            onRange = {},
                            onAnchor = {},
                            now = { java.time.LocalTime.of(10, 0) },
                            daysOf = { ScreenState.Ready(run) },
                            layersOf = { ScreenState.Loading },
                            onLayers = {},
                            onDay = {},
                            onOpen = { opens += it },
                        )
                    }
                }
            }
        }
        rule.waitForIdle()
    }

    // @feature:calendar.views
    @Test
    fun aBlockSaysItsTimeAndOpensWithoutAFinger() {
        val opens = mutableListOf<TaskRow>()
        show(CalendarRange.ThreeDays, opens)
        assertNamed()
        val block = rule.onAllNodes(hasTestTag("calendar-block") and hasText("Release")).onFirst()
        val config = block.fetchSemanticsNode().config
        assertEquals("9:00 AM–9:30 AM", config[SemanticsProperties.StateDescription].replace('\u202f', ' '))
        assertEquals(Role.Button, config[SemanticsProperties.Role])
        block.performSemanticsAction(SemanticsActions.OnClick)
        rule.waitForIdle()
        assertEquals(listOf("Release"), opens.map { it.title })
    }

    private fun MonthItem.looked() = copy(lookOnly = true)

    /** The run with all of it in lists that may only be looked at. */
    private val looked = run.copy(days = run.days.map { d ->
        d.copy(spans = d.spans.map { it.looked() }, untimed = d.untimed.map { it.looked() }, blocks = d.blocks.map { it.copy(item = it.item.looked()) })
    })

    // @feature:share.look-only
    @Test
    fun aTaskToLookAtHasNoBoxInTheSchedule() {
        show(CalendarRange.Schedule, run = looked)
        assertTrue(rule.onAllNodesWithTag("calendar-schedule-row").fetchSemanticsNodes().isNotEmpty())
        assertEquals(0, rule.onAllNodesWithTag("calendar-schedule-check").fetchSemanticsNodes().size)
    }

    /** It opens, and isn't moved: no moves without a finger either. */
    // @feature:share.look-only
    @Test
    fun aTaskToLookAtOpensAndStaysWhereItIs() {
        val opens = mutableListOf<TaskRow>()
        show(CalendarRange.ThreeDays, opens, run = looked)
        val blocks = rule.onAllNodesWithTag("calendar-block").fetchSemanticsNodes()
        assertTrue(blocks.isNotEmpty())
        assertTrue(blocks.all { it.config.getOrNull(SemanticsActions.CustomActions).isNullOrEmpty() })
        rule.onAllNodes(hasTestTag("calendar-block") and hasText("Release")).onFirst().performSemanticsAction(SemanticsActions.OnClick)
        rule.waitForIdle()
        assertEquals(listOf(true), opens.map { it.lookOnly })
    }

    /** German's hours on a 12-hour clock are long ("9 Uhr AM"): the grid leaves them room (KffMuG5y). */
    // @feature:calendar.views
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi")
    @Test
    fun aLongHourIsReadWhole() {
        show(CalendarRange.ThreeDays, synced = SettingsModel(timeFormat = "12"))
        val hours = rule.onAllNodesWithTag("calendar-hour-label").fetchSemanticsNodes().map { n ->
            mutableListOf<TextLayoutResult>().also { n.config[SemanticsActions.GetTextLayoutResult].action!!(it) }.first()
        }
        assertTrue(hours.toString(), hours.any { "AM" in it.layoutInput.text })
        assertEquals(emptyList<String>(), hours.filter { it.hasVisualOverflow || it.isLineEllipsized(0) }.map { it.layoutInput.text.text })
    }

    // @feature:calendar.views
    @Test
    fun aMonthsDaySaysItsDateAndAllThatsOnIt() {
        show(CalendarRange.Month)
        assertNamed()
        val days = said("calendar-month-day")
        assertTrue(days.toString(), "Tuesday, December 15, Today, Review PR, Call mom, Team sync, Lunch with Sam" in days)
        // A bar over the day, a completed task, a deadline.
        assertTrue(days.toString(), "Wednesday, December 2, Conference" in days)
        assertTrue(days.toString(), "Tuesday, December 1, Water the plants, Pay rent (done)" in days)
        assertTrue(days.toString(), "Friday, December 11, Quarterly report (Deadline)" in days)
        // The days say the bars: these don't say themselves again.
        val bars = rule.onAllNodesWithTag("calendar-span").fetchSemanticsNodes()
        assertTrue(bars.isNotEmpty())
        assertTrue(bars.all { SemanticsProperties.HideFromAccessibility in it.config })
    }

    // @feature:calendar.views
    @Test
    fun theSchedulesCheckboxesSayTheirTask() {
        val checks = mutableListOf<String>()
        show(CalendarRange.Schedule, checks = checks)
        assertNamed()
        val names = said("calendar-schedule-check")
        assertTrue(names.isNotEmpty())
        // (A box alone would be "": its task's title is what it is about.)
        val titles = run.days.flatMap { d -> d.spans + d.untimed + d.blocks.map { it.item } }.map { it.title } + run.bars.map { it.title }
        assertEquals(emptyList<String>(), names.filter { n -> titles.none { it.isNotEmpty() && it in n } })
        rule.onAllNodesWithTag("calendar-schedule-check").onFirst().performClick()
        assertEquals(1, checks.size)
    }

    // @feature:habits.past-days
    @Test
    fun aRoutinesDaysSayWhichDayAndHowItWent() {
        val model = sampleRoutines(RoutinesView.Week)
        val r = model.groups[1].routines[0]
        val today = model.today
        rule.setContent {
            EnsydoTheme {
                androidx.compose.foundation.layout.Column {
                    RoutineCard(r, RoutinesView.Week, today, model.days, model.month, LocalColors.current) {}
                    RoutineRow(r, LocalColors.current) {}
                }
            }
        }
        rule.waitForIdle()
        assertNamed()
        val days = said("routine-day")
        assertTrue(days.toString(), days.all { it.startsWith("${r.name}, ") && ": " in it })
        assertTrue(days.toString(), days.any { it.startsWith("${r.name}, Today: ") })
    }

    // @feature:tasks.description
    @Test
    fun aNotesCheckboxSaysItsLine() {
        val model = NotesModel.parseOpen(
            javaClass.getResource("/notes-sample.json")!!.readText(),
            javaClass.getResource("/notes-sample.md")!!.readText(),
        )
        rule.setContent { EnsydoTheme { NotesEditorContent(model, { true }, { _, _, _ -> }) } }
        rule.waitForIdle()
        val at = model.rows.indices.filter { model.rows[it].marker is NoteMarker.Check }
        assertTrue(at.isNotEmpty())
        for (i in at) assertEquals(listOf(model.rows[i].text), said("notes-check-$i"))
    }

    // @feature:tasks.description
    @Test
    fun aNotesTableKeepsAllItsTextAtDoubleSize() {
        val model = NotesModel.parseOpen(
            javaClass.getResource("/notes-tables-sample.json")!!.readText(),
            javaClass.getResource("/notes-tables-sample.md")!!.readText(),
        )
        rule.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) {
                EnsydoTheme { Box(Modifier.verticalScroll(rememberScrollState())) { NotesEditorContent(model, { true }, { _, _, _ -> }) } }
            }
        }
        rule.waitForIdle()
        var fields = 0
        for (n in rule.onAllNodes(isRoot()).fetchSemanticsNodes().flatMap(::under)) {
            val ask = n.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action ?: continue
            val out = mutableListOf<TextLayoutResult>()
            if (!ask(out)) continue
            fields++
            val text = out.first()
            assertTrue("${text.layoutInput.text}: ${text.size} in ${n.size}", text.size.height <= n.size.height + 1 && !text.hasVisualOverflow)
        }
        assertTrue(fields >= model.rows.size)
    }

    // @feature:keys.global
    @Test
    fun aTapHasARingOnlyWhileAKeyboardIsOnIt() {
        val focus = FocusRequester()
        lateinit var input: androidx.compose.ui.input.InputModeManager
        rule.setContent {
            input = LocalInputModeManager.current
            EnsydoTheme { Box(Modifier.testTag("it").size(48.dp).focusRequester(focus).tap {}) }
        }
        fun ink(): Int = rule.runOnIdle {
            val view = (rule.onRoot().fetchSemanticsNode().root as ViewRootForTest).view
            Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888).also { view.draw(Canvas(it)) }.getPixel(view.resources.displayMetrics.density.toInt() * 24, 1)
        }
        rule.waitForIdle()
        val bare = ink()
        rule.runOnIdle {
            input.requestInputMode(InputMode.Keyboard)
            focus.requestFocus()
        }
        rule.waitForIdle()
        assertTrue(ink() != bare)
    }
}
