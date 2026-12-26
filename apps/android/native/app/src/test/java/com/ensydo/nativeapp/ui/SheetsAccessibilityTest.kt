package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.click
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.backup.RestoreActions
import com.ensydo.nativeapp.backup.RestoreBody
import com.ensydo.nativeapp.backup.RestoreUi
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.await
import com.ensydo.nativeapp.screens.list.ChipBar
import com.ensydo.nativeapp.screens.list.ChipTaps
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.FilterBar
import com.ensydo.nativeapp.screens.list.sampleFilteredList
import com.ensydo.nativeapp.ui.dates.OtherReminder
import com.ensydo.nativeapp.ui.dates.TimeWheel
import com.ensydo.nativeapp.ui.dates.WhenContent
import com.ensydo.nativeapp.ui.dates.WhenEdit
import com.ensydo.nativeapp.ui.dates.WhenModel
import com.ensydo.nativeapp.ui.dates.WhenPage
import com.ensydo.nativeapp.ui.dates.emptyCard
import com.ensydo.nativeapp.ui.dates.reminderCard
import com.ensydo.nativeapp.ui.dates.repeatCard
import com.ensydo.nativeapp.ui.dates.sampleCard
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The sheets of the list screens with TalkBack (eTJgNVCf): headed, every control named, and rows that say whether they're on. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class SheetsAccessibilityTest : NotesComposeTest() {
    private fun <T> SemanticsNode.at(key: SemanticsPropertyKey<T>): T? = config.getOrNull(key)

    private fun words(n: SemanticsNode) = n.at(SemanticsProperties.Text).orEmpty().map { it.text }

    private fun under(n: SemanticsNode): List<SemanticsNode> = listOf(n) + n.children.flatMap(::under)

    private fun all() = rule.onAllNodes(isRoot()).fetchSemanticsNodes().flatMap(::under)

    private fun show(content: @Composable () -> Unit) {
        rule.setContent { EnsydoTheme { content() } }
        rule.waitForIdle()
    }

    private fun assertNamed() {
        val controls = all().filter { it.at(SemanticsActions.OnClick) != null }
        assertTrue(controls.isNotEmpty())
        for (n in controls) {
            val named = words(n).any { it.isNotBlank() } || !n.at(SemanticsProperties.ContentDescription).isNullOrEmpty()
            assertTrue("${n.at(SemanticsProperties.TestTag)} has no name", named)
        }
    }

    private fun headings() = all().filter { it.at(SemanticsProperties.Heading) != null }.map { it.at(SemanticsProperties.ContentDescription)?.first() ?: words(it).first() }

    private fun rows(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes()

    // @feature:tasks.batch-actions
    @Test
    fun `a tag says whether it is on all, some or none of the tasks`() {
        fun row(tag: String, on: Boolean, trail: String?) = JSONObject().put("tag", tag).put("color", "teal").put("on", on).put("trail", trail ?: JSONObject.NULL).put("add", !on)
        val screens = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
                onChange()
                return AutoCloseable {}
            }

            override fun read(key: String): String = JSONObject().put("screen", "tagPicker").put("ids", JSONArray(listOf("a", "b"))).put("first", JSONArray(listOf("work", "home")))
                .put("rows", JSONArray().put(row("work", true, null)).put(row("home", false, "1/2")).put(row("garden", false, null))).put("typed", "").put("canCreate", false).toString()

            override fun send(event: () -> JSONObject) {}
        }
        show { TagSheet(screens, listOf("a", "b"), visible = true, onDismiss = {}, onPick = { _, _ -> }) }
        rule.await { rows("tag-option").size == 3 }
        assertNamed()
        assertEquals(listOf("Tags"), headings())
        assertEquals(listOf(ToggleableState.On, ToggleableState.Indeterminate, ToggleableState.Off), rows("tag-option").map { it.at(SemanticsProperties.ToggleableState) })
        assertEquals(listOf("Add tag"), words(rule.onNodeWithTag("tag-field").fetchSemanticsNode()))
    }

    // @feature:tags.filter
    @Test
    fun `a filter says what is in and what is left out`() {
        show { FilterBar(sampleFilteredList.chips, ChipTaps()) }
        assertNamed()
        val reset = rule.onNodeWithTag("filter-reset").fetchSemanticsNode()
        assertEquals(Role.Button, reset.at(SemanticsProperties.Role))
        assertEquals(null, reset.at(SemanticsProperties.Selected))
        rule.onNodeWithTag("tag-filter").performScrollTo().performClick()
        rule.waitForIdle()
        assertNamed()
        assertEquals(listOf("Tags"), headings())
        assertEquals(listOf("home", "print", "work"), rows("tag-filter-row").map { words(it).first() })
        assertEquals(listOf(null, null, true), rows("tag-filter-row").map { it.at(SemanticsProperties.Selected) })
        assertEquals(listOf(null, "Not print", null), rows("tag-filter-row").map { it.at(SemanticsProperties.StateDescription) })
    }

    /** Checked says it for two of its three states: what a tap does tells them apart. */
    // @feature:views.completed-toggle
    @Test
    fun `the Completed chip says what a tap does`() {
        var bar by mutableStateOf(sampleFilteredList.chips)
        fun does(mode: DoneMode, board: Boolean = false, column: Boolean = false): String? {
            rule.runOnIdle { bar = ChipBar(bar.filters, 2, mode, board = board, doneColumn = column) }
            rule.waitForIdle()
            return rule.onNodeWithTag("filter-completed").fetchSemanticsNode().at(SemanticsActions.OnClick)!!.label
        }
        var taps = 0
        show { FilterBar(bar, ChipTaps(onCycleDone = { taps++ })) }
        assertEquals("Show completed tasks in their places", does(DoneMode.Off))
        assertEquals("Show them in a Completed section at the end", does(DoneMode.Inline))
        assertEquals("Hide completed tasks", does(DoneMode.Section))
        // A board has no such section, and a list's has a column for them.
        assertEquals("Hide completed tasks", does(DoneMode.Inline, board = true))
        assertEquals("Show completed tasks in their places", does(DoneMode.Off, board = true))
        assertEquals("Show the Completed column", does(DoneMode.Off, board = true, column = true))
        rule.onNodeWithTag("filter-completed").performClick()
        rule.runOnIdle { assertEquals(1, taps) }
    }

    private fun turn(tag: String, to: Float) {
        rule.onNodeWithTag(tag).performSemanticsAction(SemanticsActions.SetProgress) { set: (Float) -> Boolean -> set(to) }
        rule.waitForIdle()
    }

    private fun value(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().at(SemanticsProperties.StateDescription)

    /** Each wheel is one control with a value, turned by a row as TalkBack does it: by a step of its range. */
    // @feature:tasks.due-date
    @Test
    fun `TalkBack turns the time's wheels`() {
        var time by mutableStateOf("11:55")
        show { TimeWheel(time, hours24 = false, onChange = { time = it }) }
        fun step(tag: String, by: Int) {
            val range = rule.onNodeWithTag(tag).fetchSemanticsNode().at(SemanticsProperties.ProgressBarRangeInfo)!!
            val all = range.range.endInclusive - range.range.start
            turn(tag, range.current + by * (if (range.steps > 0) all / (range.steps + 1) else all / 20))
        }
        assertEquals(listOf("Hour", "Minute", "AM or PM"), listOf("time-hour", "time-minute", "time-ampm").map { rule.onNodeWithTag(it).fetchSemanticsNode().at(SemanticsProperties.ContentDescription)!!.single() })
        assertEquals(listOf("11", "55", "AM"), listOf("time-hour", "time-minute", "time-ampm").map(::value))
        // (Only the wheels and the colon: the rows aren't read.)
        assertEquals(listOf(":"), all().flatMap(::words))
        step("time-hour", -1)
        assertEquals("10:55", time)
        step("time-minute", -1)
        assertEquals("10:50", time)
        step("time-ampm", 1)
        assertEquals("22:50", time)
        assertEquals("PM", value("time-ampm"))
        step("time-ampm", -1)
        assertEquals("10:50", time)
        turn("time-hour", 0f)
        assertEquals("00:50", time)
        assertEquals("12", value("time-hour"))
    }

    // @feature:habits.reminders
    @Test
    fun `TalkBack turns a routine's reminder time`() {
        show { TimePicker("reminder", {}) }
        assertNamed()
        val hour = value("time-hour")
        val at = rule.onNodeWithTag("time-hour").fetchSemanticsNode().at(SemanticsProperties.ProgressBarRangeInfo)!!.current
        turn("time-hour", at + 1)
        assertTrue(value("time-hour") != hour)
        assertEquals(at + 1, rule.onNodeWithTag("time-hour").fetchSemanticsNode().at(SemanticsProperties.ProgressBarRangeInfo)!!.current)
    }

    /** Compose's own scrolls follow the phone's setting only: with the app's Animations off, the page is there at once. */
    @Test
    fun `with Animations off a list and a pager are there at once`() {
        fun after(motion: Motion): Pair<Int, Int> {
            rule.mainClock.autoAdvance = false
            rule.runOnIdle {
                scope.launch { list.scrollTo(0, Motion(reduced = true)); pager.turnTo(0, Motion(reduced = true)); launch { list.scrollTo(30, motion) }; launch { pager.turnTo(3, motion) } }
            }
            rule.mainClock.advanceTimeBy(64)
            val there = rule.runOnIdle { list.firstVisibleItemIndex to pager.currentPage }
            rule.mainClock.autoAdvance = true
            rule.waitForIdle()
            assertEquals(30 to 3, rule.runOnIdle { list.firstVisibleItemIndex to pager.currentPage })
            return there
        }
        show {
            scope = rememberCoroutineScope()
            Column {
                LazyColumn(Modifier.height(200.dp), list) { items(100) { Box(Modifier.size(40.dp)) } }
                HorizontalPager(pager, Modifier.height(100.dp)) { Box(Modifier.size(40.dp)) }
            }
        }
        assertEquals(30 to 3, after(Motion(reduced = true)))
        assertTrue(after(Motion()) != (30 to 3))
    }

    private val list = LazyListState()
    private val pager = PagerState { 5 }
    private lateinit var scope: CoroutineScope

    /** The tile around a tile's × takes taps itself: the × is 48 dp on its own, beside its 32 dp circle too. */
    // @feature:tasks.due-date
    @Test
    fun `a tap beside a tile's clear button still clears it`() {
        val edits = ArrayList<WhenEdit>()
        show { WhenContent(WhenModel.parse(JSONObject(sampleCard)), WhenPage.Main, { edits += it }, {}, read = { null }) }
        val clears = all().filter { it.at(SemanticsProperties.TestTag)?.endsWith("-clear") == true && it.at(SemanticsProperties.TestTag) != "when-clear" }
        assertTrue(clears.isNotEmpty())
        for (n in clears) {
            val tag = n.at(SemanticsProperties.TestTag)!!
            val size = with(rule.density) { n.size.width.toDp() to n.size.height.toDp() }
            assertTrue("$tag is $size", size.first >= 47.5.dp && size.second >= 47.5.dp)
        }
        val before = edits.size
        rule.onNodeWithTag(clears.first().at(SemanticsProperties.TestTag)!!).performTouchInput { click(Offset(2f, centerY)) }
        rule.waitForIdle()
        assertEquals(before + 1, edits.size)
    }

    /** The label is read with the field; what's typed isn't replaced by it. */
    // @feature:lists.edit
    @Test
    fun `a field has its label`() {
        show { Column { ListEditBody("Work", colors = FakeColorPicker) { _, _, _, _, _, _, _ -> } } }
        assertNamed()
        assertEquals(listOf("Edit list"), headings())
        val name = rule.onNodeWithTag("list-name").fetchSemanticsNode()
        assertEquals(listOf("Name"), words(name))
        assertEquals("Work", name.at(SemanticsProperties.EditableText)!!.text)
        assertEquals(null, name.at(SemanticsProperties.ContentDescription))
    }

    // @feature:tasks.due-date
    @Test
    fun `When's tiles say what needs a start first`() {
        val noStart = JSONObject(emptyCard).apply { getJSONObject("picker").put("start", JSONObject.NULL) }
        show { WhenContent(WhenModel.parse(noStart), WhenPage.Main, {}, {}, read = { null }) }
        assertNamed()
        for (tile in listOf("time", "repeat", "reminder")) {
            assertTrue(tile, rule.onNodeWithTag("tile-$tile").fetchSemanticsNode().at(SemanticsProperties.Disabled) != null)
        }
        assertEquals(null, rule.onNodeWithTag("tile-deadline").fetchSemanticsNode().at(SemanticsProperties.Disabled))
        rule.onNodeWithTag("tile-deadline").performClick()
        rule.waitForIdle()
        assertNamed()
        assertEquals("Back: Deadline", headings().first())
        // (Said once: the button's name has the title.)
        assertEquals(emptyList<String>(), words(rule.onNodeWithTag("page-back").fetchSemanticsNode()))
    }

    @Test
    fun `every page of When has names`() {
        var page by mutableStateOf(WhenPage.Main)
        val cards = mapOf(WhenPage.Repeat to repeatCard, WhenPage.Reminders to reminderCard, WhenPage.DeadlineReminders to reminderCard)
        show { key(page) { WhenContent(WhenModel.parse(JSONObject(cards[page] ?: sampleCard)), page, {}, {}, other = { _, _, _ -> null }) } }
        for (p in WhenPage.entries) {
            rule.runOnIdle { page = p }
            rule.waitForIdle()
            assertNamed()
        }
    }

    /** What the sheet says about a deadline or a reminder is there whole at the largest text size. */
    @Test
    @Config(fontScale = 2f)
    fun `no date is cut off at double text size`() {
        var page by mutableStateOf(WhenPage.Deadline)
        val answer = """{"timed":true,"days":[0,1],"units":[1,60,1440],"most":60,"amount":30,"minutes":30,
            "word":{"kind":"before","amount":30,"unit":"minute"},
            "fires":{"date":"2026-12-30","time":"09:30","days":7,"word":"date"},"canAdd":true}"""
        val cards = mapOf(WhenPage.Reminders to reminderCard)
        show { key(page) { WhenContent(WhenModel.parse(JSONObject(cards[page] ?: sampleCard)), page, {}, {}, other = { _, _, _ -> OtherReminder.parse(answer) }) } }
        fun assertWhole(tag: String) {
            val nodes = rows(tag)
            assertTrue(tag, nodes.isNotEmpty())
            for (n in nodes) {
                val l = ArrayList<TextLayoutResult>().also { n.config[SemanticsActions.GetTextLayoutResult].action!!(it) }.single()
                assertTrue("${words(n)} is cut", (0 until l.lineCount).none(l::isLineEllipsized))
            }
        }
        assertWhole("deadline-words")
        rule.runOnIdle { page = WhenPage.Reminders }
        assertWhole("reminder-when")
        rule.onNodeWithTag("reminder-custom-start").performClick()
        assertWhole("reminder-other-when")
    }

    // @feature:backup.restore
    @Test
    @Config(qualifiers = "de-w360dp-h800dp-xhdpi", fontScale = 2f)
    fun `which backup was picked can be read with the largest letters`() {
        val restore = RestoreUi(open = true, picked = true, createdAt = "2026-12-26T09:19:00.000Z")
        show { Column { RestoreBody(restore, RestoreActions(onPick = {}, onRun = {}, onClose = {}, onDrafts = {})) } }
        val l = ArrayList<TextLayoutResult>().also { rule.onNodeWithTag("restore-info").fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(it) }.single()
        assertTrue("the date is cut", (0 until l.lineCount).none(l::isLineEllipsized))
    }

    /** A sheet only its own button closes has no handle that says it does. */
    @Test
    fun `the handle closes the sheet`() {
        var closed = 0
        var dismissible by mutableStateOf(true)
        show { key(dismissible) { EnsydoSheet(visible = true, onDismiss = { closed++ }, dismissible = dismissible) { SheetTitle("Tags") } } }
        rule.onNodeWithContentDescription("Close").performClick()
        rule.waitForIdle()
        assertEquals(1, closed)
        rule.runOnIdle { dismissible = false }
        rule.waitForIdle()
        rule.onNodeWithContentDescription("Close").assertDoesNotExist()
        assertEquals(listOf("Tags"), headings())
    }

    /** The page behind a sheet is a stop for a screen reader where touching it closes the sheet, and only there. */
    @Test
    @Config(qualifiers = "+de")
    fun `the page behind a sheet says it closes the sheet, in German too`() {
        var closed = 0
        var dismissible by mutableStateOf(true)
        show { key(dismissible) { EnsydoSheet(visible = true, onDismiss = { closed++ }, dismissible = dismissible) { SheetTitle("Tags") } } }
        rule.onNodeWithContentDescription("Tabelle schließen").assertDoesNotExist()
        // The page behind it and the handle.
        rule.onAllNodesWithContentDescription("Schließen").assertCountEquals(2)
        rule.runOnIdle { dismissible = false }
        rule.waitForIdle()
        rule.onAllNodesWithContentDescription("Schließen").assertCountEquals(0)
        assertEquals(0, closed)
    }

    private fun top() = rule.onNodeWithTag("sheet-top").fetchSemanticsNode().positionInRoot.y

    private fun screen() = rule.onAllNodes(isRoot()).fetchSemanticsNodes().maxOf { it.size.height }

    /** The routine's details and the privacy note, as the web's sheets with `detents`. */
    private fun showHalf(tall: Boolean = true, onDismiss: () -> Unit = {}) = show {
        EnsydoSheet(visible = true, onDismiss = onDismiss, half = true) {
            Box(Modifier.fillMaxWidth().height(if (tall) 800.dp else 200.dp).testTag("sheet-top")) {
                Box(Modifier.align(Alignment.BottomCenter).inSight().size(40.dp).testTag("sheet-foot"))
            }
        }
    }

    // @feature:views.sheet-drag
    @Test
    fun `a tall sheet rests half open, and a drag takes it up, back to half and away`() {
        var closed = 0
        showHalf { closed++ }
        val half = top()
        assertTrue("$half of ${screen()}", half > screen() / 2)
        rule.onNodeWithTag("sheet-top").performTouchInput { swipe(Offset(centerX, 300f), Offset(centerX, -900f), 600) }
        rule.waitForIdle()
        val full = top()
        assertTrue("$full after $half", full < screen() / 4)
        rule.onNodeWithTag("sheet-top").performTouchInput { swipe(Offset(centerX, 100f), Offset(centerX, 100f + half - full), 1500) }
        rule.waitForIdle()
        assertEquals(half, top(), 1f)
        assertEquals(0, closed)
        rule.onNodeWithTag("sheet-top").performTouchInput { swipe(Offset(centerX, 10f), Offset(centerX, 1000f), 200) }
        rule.waitForIdle()
        assertEquals(1, closed)
    }

    // @feature:views.sheet-drag
    @Test
    fun `TalkBack opens a half sheet all the way and back, and its handle says what a tap does`() {
        showHalf()
        val half = top()
        val open = rule.onNodeWithContentDescription("Open full screen")
        open.assert(SemanticsMatcher.keyIsDefined(SemanticsActions.Dismiss))
        open.performSemanticsAction(SemanticsActions.Expand)
        rule.waitForIdle()
        assertTrue(top() < half)
        rule.onNodeWithContentDescription("Close").performSemanticsAction(SemanticsActions.Collapse)
        rule.waitForIdle()
        assertEquals(half, top(), 1f)
        rule.onNodeWithContentDescription("Open full screen").performClick()
        rule.waitForIdle()
        assertTrue(top() < half)
    }

    // @feature:views.sheet-drag
    @Test
    fun `what stands at a sheet's bottom stays in sight half open`() {
        showHalf()
        fun foot() = rule.onNodeWithTag("sheet-foot").fetchSemanticsNode().let { it.positionInRoot.y + it.size.height }
        assertEquals(screen().toFloat(), foot(), 2f)
        rule.onNodeWithContentDescription("Open full screen").performClick()
        rule.waitForIdle()
        val end = rule.onNodeWithTag("sheet-top").fetchSemanticsNode().let { it.positionInRoot.y + it.size.height }
        assertEquals(minOf(end, screen().toFloat()), foot(), 2f)
    }

    @Test
    fun `a short sheet opens whole`() {
        showHalf(tall = false)
        rule.onNodeWithContentDescription("Close").assertExists()
        assertTrue(top() + 200 <= screen())
    }
}

