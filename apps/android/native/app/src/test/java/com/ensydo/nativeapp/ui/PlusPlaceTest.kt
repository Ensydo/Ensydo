package com.ensydo.nativeapp.ui

import android.view.View
import androidx.activity.BackEventCompat
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.performTouchInput
import androidx.core.graphics.createBitmap
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.ListContent
import com.ensydo.nativeapp.screens.list.ListPart
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.PartRow
import com.ensydo.nativeapp.screens.list.sampleList
import com.ensydo.nativeapp.ui.lucide.List
import kotlin.math.abs
import kotlin.math.max
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** + let go in a list (d8W6HFBl): its card stands for a place there, from the drop until the task's own row has it. */
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-mdpi")
@OptIn(ExperimentalTestApi::class)
class PlusPlaceTest : NotesComposeTest() {
    /** How long a card's notes take to open (ms). */
    private var slowNotes = 0L

    private class SlowNotes(private val ms: Long, private val core: NotesCore = FakeNotesCore()) : NotesCore by core {
        override fun open(markdown: String): String {
            Thread.sleep(ms)
            return core.open(markdown)
        }
    }

    private val ui = Chrome()
    private var rows by mutableStateOf(listOf("a", "b", "c", "d"))
    private val newest get() = ui.adds.newest
    private var adds = 0
    private val tapped = mutableListOf<String>()

    /** Add another: the next card comes at once; else it's still waited for. */
    private var chains = true

    /** The core's word on an add another, when it isn't at once ([chains] off). */
    private var word: (id: String) -> Unit = {}
    private var dev by mutableStateOf(DevState())

    /** The page's parts; by default its [rows]. */
    private var parts: () -> List<ListPart> = { listOf(ListPart("none", null, rows.map { row(it) }, rows.size)) }

    private fun row(id: String, plus: Boolean = true) = PartRow(TaskRow(id, "Task $id", false, "work"), 0, plus = plus)

    /** What the core does with an add: by default the row comes right below "a", at once. */
    private var added: () -> Unit = { arrive("a") }
    private lateinit var activity: ComponentActivity
    private lateinit var root: View

    private fun arrive(below: String?, id: String = "new${++adds}") {
        ui.adds.ended(id)
        comes(below, id)
    }

    /** The list has the task [id], which the core tells of on its own ([arrive]: at once). */
    private fun comes(below: String?, id: String) {
        rows = if (below == null) rows else rows.flatMap { if (it == below) listOf(it, id) else listOf(it) }
    }

    private fun show(count: Int = 4, motion: Motion = Motion()) {
        if (count != 4) rows = List(count) { "r$it" }
        ui.plusDropsOn(Route.List("work"))
        rule.mainClock.autoAdvance = false
        rule.setContent {
            root = LocalView.current
            activity = root.context as ComponentActivity
            EnsydoTheme {
                CompositionLocalProvider(LocalBarShape provides BarShape.Five, LocalPlusHost provides ui, LocalDev provides dev, LocalMotion provides motion) {
                    Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                        val scope = rememberCoroutineScope()
                        val state = rememberLazyListState()
                        val model = sampleList.copy(parts = parts())
                        ListContent(
                            ScreenState.Ready(model), emptySet(), ui, PageHead("Work", LucidePaths.List, LocalColors.current.foreground), "route-list", state,
                            { tapped += it.id }, { _, _ -> }, {}, {}, {}, {}, {},
                        )
                        BarLayer(
                            ui = ui, cards = remember { BarCardState(scope) }, current = 1, barAlpha = 1f, barSink = 0f,
                            onPlace = { _, _ -> }, onSearchAgain = {}, onNewTask = {}, onHoldPick = {}, browse = {}, search = {},
                        )
                        ui.card?.let { req ->
                            key(req.nonce) {
                                TaskCardOverlay(
                                    req = req, listName = "Work", inInbox = false,
                                    rowRect = { ui.rowBounds[it] },
                                    onSave = {},
                                    onSaveNew = { _, _, _ ->
                                        ui.adds.sent()
                                        ui.landing?.sent()
                                        added()
                                        true
                                    },
                                    onAddAgain = { _, _, _, sent ->
                                        ui.adds.sent()
                                        sent()
                                        added()
                                        // (As [addAgain] does.)
                                        word = { id -> if (ui.card?.nonce == req.nonce && !req.hand.leaving) ui.card = CardRequest(null, CardOrigin.None, beside = Beside(id, before = false), still = true, text = req.hand.late()).inPlace(ui, req) }
                                        if (chains) word(newest!!)
                                    },
                                    onRename = { _, _ -> },
                                    notesCore = remember { SlowNotes(slowNotes) },
                                    onDone = { ui.card = null },
                                    onCheckOff = {}, onUncheck = {},
                                )
                            }
                        }
                    }
                }
            }
        }
        step(100)
    }

    private fun step(ms: Long = 16) {
        rule.mainClock.advanceTimeBy(ms)
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
    }

    private fun there(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()
    private fun bounds(tag: String): Rect = rule.onNode(hasTestTag(tag) and inSight).fetchSemanticsNode().run { Rect(positionInRoot, androidx.compose.ui.geometry.Size(size.width.toFloat(), size.height.toFloat())) }

    /** + dragged to right below the task [id] and let go. */
    private fun dropBelow(id: String) = dropAt(Offset(120f, bounds("task-$id").bottom))

    private fun dropAt(to: Offset) {
        val plus = bounds("new-task")
        rule.onNodeWithTag("new-task").performTouchInput {
            down(center)
            moveTo(center + (to - plus.center) / 2f)
            moveTo(center + to - plus.center)
        }
        step(400)
        rule.onNodeWithTag("new-task").performTouchInput { up() }
        var frames = 0
        while (!there("card-surface")) { step(); check(++frames < 10) }
    }

    /** The card is open, with its notes (they come off the main thread, and make it higher). */
    private fun opened() {
        step(900)
        var tries = 0
        while (!there("notes-row-0")) { Thread.sleep(10); step(); check(++tries < 500) }
        step(300)
    }

    private fun type(title: String) {
        rule.onNodeWithTag("new-task-input").performTextInput(title)
        step(50)
    }

    private fun pixel(x: Int, y: Int): Int {
        val shot = createBitmap(root.width, root.height)
        rule.runOnUiThread { root.draw(android.graphics.Canvas(shot)) }
        return shot.getPixel(x, y)
    }

    /** The first line below [from] with writing on it: where what's there is drawn. */
    private fun writing(from: Int, x: IntRange = 40..110): Int {
        val shot = createBitmap(root.width, root.height)
        rule.runOnUiThread { root.draw(android.graphics.Canvas(shot)) }
        return (from until shot.height).first { y -> x.map { shot.getPixel(it, y) }.distinct().size > 3 }
    }

    // @feature:tasks.add-drag-plus
    @Test
    fun the_plus_turns_into_its_row_and_the_card_grows_out_of_it() {
        show()
        val plus = bounds("new-task")
        dropBelow("a")
        val place = (ui.card?.origin as CardOrigin.Spot).place
        val first = bounds("card-surface")
        assertTrue("it starts as the +: $first", first.width < plus.width * 1.6f && first.height < plus.height * 1.3f)
        // Its row, before the card is any larger.
        var frames = 0
        while (!place.face) { step(); check(++frames < 60) }
        val row = place.rect()!!
        assertEquals(bounds("task-a").bottom, row.top, 6f)
        assertEquals(row.top, bounds("card-surface").top, 6f)
        assertEquals(row.width, bounds("card-surface").width, 24f)
        // One movement: from there on it only grows.
        var h = bounds("card-surface").height
        repeat(30) {
            step()
            val now = bounds("card-surface").height
            assertTrue("$h to $now", now >= h - 1f)
            h = now
        }
        assertTrue("the card is open: $h", h > 100f)
        assertTrue("the gap stays open", ui.plusRoom!!.shareAt(place) == 1f)
    }

    // @feature:tasks.add-drag-plus
    @Test
    fun its_place_shows_the_title_and_is_nothing_for_talkback() {
        show()
        dropBelow("a")
        opened()
        type("Call the venue")
        assertEquals("Call the venue", ui.place?.title)
        val node = rule.onNodeWithTag("plus-place").fetchSemanticsNode()
        assertFalse(node.config.contains(SemanticsProperties.Text))
        assertTrue(node.children.isEmpty())
        assertEquals("no row of the list", 4, rows.count { there("task-$it") })
    }

    /** The row takes the place without the ones below it moving at all, however late it comes. */
    // @feature:tasks.add-drag-plus
    @Test
    fun added_its_row_takes_the_place_and_nothing_jumps() {
        for (late in listOf(false, true)) {
            if (late) {
                adds = 10
                rows = listOf("a", "b", "c", "d")
                step(200)
            } else {
                show()
            }
            var arrives = {}
            added = { if (late) arrives = { arrive("a") } else arrive("a") }
            dropBelow("a")
            opened()
            type("Call")
            rule.onNodeWithTag("new-task-save").performClick()
            step(16)
            val place = ui.landing!!
            if (late) { step(200); arrives(); step(16) }
            // The row below (its writing) from frame to frame: it only comes up, a few px at a time.
            var last = Int.MAX_VALUE
            var frames = 0
            while (ui.landing != null) {
                step()
                check(++frames < 120) { "it never landed" }
                if (ui.card != null) continue
                val y = writing((bounds("task-a").bottom + 50f).toInt())
                if (last != Int.MAX_VALUE) assertTrue("late=$late frame $frames: $last to $y", y <= last + 1 && last - y < 10)
                last = y
            }
            step(1200)
            assertNull(ui.place)
            assertEquals(1f, place.given)
            assertFalse(there("plus-place"))
            assertTrue(there("task-${newest}"))
            assertFalse(ui.plusGrows)
        }
    }

    /** The list may have the task before the core tells which it is (it does on a phone): it's in its place all the same, and not seen twice. */
    // @feature:tasks.add-drag-plus
    @Test
    fun a_row_that_comes_before_its_adds_end_takes_the_place_too() {
        chains = false
        show()
        for (again in listOf(false, true)) {
            added = {}
            dropBelow("a")
            opened()
            type("Call")
            val before = ui.place!!.rect()!!
            if (again) again() else rule.onNodeWithTag("new-task-save").performClick()
            step(16)
            val place = ui.landing!!
            val id = "early$again"
            rule.runOnUiThread { comes("a", id) }
            repeat(4) {
                step()
                assertEquals("again=$again", id, place.id())
                assertTrue("again=$again: only the place's row shows", place.hides(id))
                // (But for the gap's own margin, which goes as it closes.)
                assertEquals("again=$again: it stays where it was", before.top, place.rect()!!.top, 4.5f)
            }
            if (again) {
                // (Its title still has to drop into it: the row waits for the next card.)
                step(600)
                assertTrue(place.hides(id))
            }
            rule.runOnUiThread {
                ui.adds.ended(id)
                if (again) word(id)
            }
            step(2500)
            assertFalse(place.hides(id))
            assertNull(ui.landing)
            rule.runOnUiThread { ui.card = null }
            step(1200)
            assertFalse(ui.plusRoom!!.open)
        }
    }

    /** One that came in elsewhere before the core's word is on screen already: it stays so. */
    // @feature:tasks.add-drag-plus
    @Test
    fun a_row_seen_elsewhere_already_does_not_blink() {
        added = {}
        show()
        dropBelow("a")
        opened()
        type("Call")
        rule.onNodeWithTag("new-task-save").performClick()
        step(16)
        val place = ui.landing!!
        rule.runOnUiThread { comes("d", "far") }
        step(48)
        assertNull(place.id())
        assertFalse(place.hides("far"))
        rule.runOnUiThread { ui.adds.ended("far") }
        repeat(60) {
            step()
            assertFalse(place.hides("far"))
        }
        step(1500)
        assertNull(ui.landing)
        assertFalse(ui.plusRoom!!.open)
    }

    /** Sorted elsewhere, or not of this page: the gap closes and nothing stays behind. */
    // @feature:tasks.add-drag-plus
    @Test
    fun a_task_that_lands_elsewhere_or_nowhere_leaves_no_gap() {
        show()
        for (below in listOf("d", null)) {
            added = { arrive(below) }
            dropBelow("a")
            opened()
            type("Call")
            rule.onNodeWithTag("new-task-save").performClick()
            step(4000)
            assertNull(ui.card)
            assertNull(ui.landing)
            assertFalse(ui.plusRoom!!.open)
            assertFalse(there("plus-place"))
        }
    }

    // @feature:tasks.add-drag-plus
    @Test
    fun cancelled_the_card_is_the_plus_again_and_the_gap_closes() {
        show()
        val home = bounds("new-task")
        dropBelow("a")
        opened()
        rule.runOnUiThread { activity.onBackPressedDispatcher.onBackPressed() }
        var last = Rect.Zero
        var frames = 0
        while (ui.card != null) {
            last = bounds("card-surface")
            step()
            check(++frames < 60)
        }
        assertEquals(home.center.x, last.center.x, 12f)
        assertEquals(home.center.y, last.center.y, 12f)
        assertEquals(home.width, last.width, 14f)
        step(400)
        assertNull(ui.place)
        assertFalse(ui.plusRoom!!.open)
        assertFalse(there("plus-place"))
        assertFalse("the + is there at once, not grown again", ui.plusGrows)
    }

    /** Low in the list the card would cover it: the rows are drawn higher while it's open, and are back after it. */
    // @feature:tasks.add-drag-plus
    @Test
    fun a_place_the_card_would_cover_stays_in_sight() {
        show(count = 30)
        dropBelow("r11")
        opened()
        val place = ui.place!!
        assertTrue("lifted: ${ui.plusLift()}", ui.plusLift() > 50f)
        assertTrue("${place.rect()} over the card at ${bounds("card-surface").top}", place.rect()!!.bottom <= bounds("card-surface").top - 8f)
        rule.runOnUiThread { activity.onBackPressedDispatcher.onBackPressed() }
        var last = ui.plusLift()
        var frames = 0
        while (ui.card != null) {
            step()
            val now = ui.plusLift()
            assertTrue("back smoothly: $last to $now", now <= last + 0.5f && last - now < 90f)
            last = now
            check(++frames < 60)
        }
        step(400)
        assertEquals(0f, ui.plusLift())
    }

    /** Shift+Enter on the title, the real way. */
    private fun again() {
        rule.onNodeWithTag("new-task-input").performKeyInput {
            keyDown(Key.ShiftLeft)
            pressKey(Key.Enter)
            keyUp(Key.ShiftLeft)
        }
        var frames = 0
        while (ui.landing == null) { step(); check(++frames < 60) }
    }

    // @feature:tasks.add-again
    @Test
    fun add_another_opens_the_next_place_below_the_one_added() {
        show()
        dropBelow("a")
        opened()
        type("One")
        val one = ui.place!!
        val high = bounds("card-surface").height
        val dark = pixel(4, 300)
        var frames = 0
        while (ui.card?.still != true) {
            if (frames == 0) again()
            step(1)
            check(++frames < 60)
        }
        assertEquals("the page stays dark", dark, pixel(4, 300))
        val next = ui.place!!
        assertEquals(PlusSpot.Next(Beside(newest!!, before = false)), next.spot)
        assertTrue("the card stays open", bounds("card-surface").height > 100f)
        assertTrue(one.flying)
        // The next card stands there from its first frame: as high, the page as dark.
        assertEquals("as high", high, bounds("card-surface").height, 1f)
        step(1500)
        assertFalse(one.flying)
        assertNull(ui.landing)
        assertEquals(bounds("task-$newest").bottom, next.rect()!!.top, 6f)
        assertEquals("", next.title)
    }

    /** Add another faster than the list follows: the rows below only make room, smoothly, and each task lands in its own place. */
    // @feature:tasks.add-again
    @Test
    fun add_another_twice_at_once_moves_no_row_by_a_jump() {
        chains = false
        show()
        // How many frames the row comes after the core's word (-1: the first two come at once), and the next one is sent
        // after its card is there; and how long (ms) that card's notes take to open, which it waits for before it sends.
        val ways = listOf(0, 4, -1).flatMap { lag -> listOf(1, 6, 14).map { Triple(lag, it, 0L) } } + Triple(0, 1, 50L) + Triple(4, 6, 50L)
        for ((lag, gap, slow) in ways) {
            val at = "lag=$lag gap=$gap slow=$slow"
            val ids = listOf("one", "two", "three").map { "$it-$lag-$gap-$slow" }
            slowNotes = slow
            rule.runOnUiThread { rows = listOf("a", "b", "c", "d") }
            step(500)
            added = {}
            dropBelow("a")
            opened()
            val due = mutableListOf<Pair<Int, () -> Unit>>()
            var frame = 0
            var low = Float.NaN
            var then = 0L
            fun frame() {
                due.filter { it.first <= frame }.also { due -= it.toSet() }.forEach { rule.runOnUiThread(it.second) }
                step()
                frame++
                val y = drawn("b")
                val now = rule.mainClock.currentTime
                if (!low.isNaN()) assertTrue("$at frame $frame: $low to $y", abs(y - low) <= 14f * (now - then) / 16)
                low = y
                then = now
            }
            ids.forEachIndexed { n, id ->
                rule.onNodeWithTag("new-task-input").performTextInput(id)
                frame()
                val nonce = ui.card!!.nonce
                var sent = false
                // (The core tells of it only once it was sent, and that's when the card's notes have settled, off the main thread.)
                added = {
                    sent = true
                    due += frame + 2 to { ui.adds.ended(id); word(id) }
                    val row = { comes(if (n == 0) "a" else ids[n - 1], id) }
                    if (lag >= 0 || n == 2) due += frame + 2 + max(lag, 0) to row
                    if (lag < 0 && n == 1) due += frame + 2 to { comes("a", ids[0]); row() }
                }
                rule.onNodeWithTag("new-task-again").performClick()
                var waits = 0
                while (!sent) { Thread.sleep(10); frame(); check(++waits < 500) }
                waits = 0
                while (ui.card!!.nonce == nonce) { frame(); check(++waits < 60) }
                repeat(gap) { frame() }
            }
            repeat(120) { frame() }
            assertEquals(at, emptyList<PlusPlace>(), ui.landings)
            assertEquals(at, listOf("a") + ids + listOf("b", "c", "d"), rows)
            assertEquals(at, bounds("task-${ids.last()}").bottom, ui.place!!.rect()!!.top, 6f)
            rule.runOnUiThread { ui.card = null }
            step(1500)
            assertFalse(ui.plusRoom!!.open)
        }
    }

    /** The row comes just after its place stopped waiting: the rows below go on from where they're drawn. */
    // @feature:tasks.add-drag-plus
    @Test
    fun a_row_that_comes_into_a_closing_gap_moves_none_by_a_jump() {
        chains = false
        show()
        var closing = 0
        for (late in 18..44 step 2) {
            val id = "late-$late"
            rule.runOnUiThread { rows = listOf("a", "b", "c", "d") }
            step(500)
            added = {}
            dropBelow("a")
            opened()
            type("One")
            rule.onNodeWithTag("new-task-save").performClick()
            var low = drawn("b")
            var then = rule.mainClock.currentTime
            repeat(90) { frame ->
                if (frame == late) {
                    val share = ui.landing?.let { ui.plusRoom!!.shareAt(it) } ?: 0f
                    if (share == 0f) return@repeat
                    if (share < 1f) closing++
                    rule.runOnUiThread { ui.adds.ended(id); word(id); comes("a", id) }
                }
                step()
                val y = drawn("b")
                val now = rule.mainClock.currentTime
                assertTrue("late=$late frame $frame: $low to $y", abs(y - low) <= 14f * (now - then) / 16)
                low = y
                then = now
            }
            step(1000)
            assertFalse(ui.plusRoom!!.open)
        }
        assertTrue("$closing came as it closed", closing >= 3)
    }

    /** Where the row [id] is drawn (its top, px in the root), the list's gaps and all. */
    private fun drawn(id: String) = ui.plusRoom!!.drawnAt(ui, ui.rowBounds[id]!!.top)

    /** Low in the list, over the raised rows: the one added lands where the list is drawn, not under the card. */
    // @feature:tasks.add-again
    @Test
    fun add_another_low_in_the_list_lands_in_sight() {
        added = { arrive("r11") }
        show(count = 30)
        dropBelow("r11")
        opened()
        type("One")
        val one = ui.place!!
        val at = one.rect()!!.top
        assertTrue(ui.plusLift() > 50f)
        again()
        var last = at
        var frames = 0
        while (ui.landing != null) {
            step()
            val now = one.rect()!!.top
            // (The next one's room opens below it: it only goes up, a little at a time.)
            assertTrue("frame $frames: $last to $now", now <= last + 1f && last - now < 30f)
            last = now
            check(++frames < 120)
        }
        assertTrue("over the card", last + 44f <= bounds("card-surface").top)
    }

    /** The core slow with an add another: the list and the place wait with the card, and the bar stays away. */
    // @feature:tasks.add-again
    @Test
    fun a_slow_add_another_keeps_its_place() {
        chains = false
        added = {}
        show(count = 30)
        dropBelow("r11")
        opened()
        type("One")
        val lift = ui.plusLift()
        again()
        step(4000)
        assertNotNull(ui.landing)
        assertEquals(lift, ui.plusLift(), 1f)
        assertTrue(ui.cardStands)
        // It failed: the card goes, and the list sinks back smoothly.
        rule.runOnUiThread { ui.adds.ended(null); ui.card = null }
        step(32)
        var last = ui.plusLift()
        assertTrue("$last of $lift", last > lift / 2)
        repeat(60) {
            step()
            assertTrue(ui.plusLift() <= last)
            last = ui.plusLift()
        }
        assertEquals(0f, last)
        assertNull(ui.landing)
        assertFalse(ui.plusRoom!!.open)
    }

    /** Closed while the core still adds it: no next card comes over the closing one, and it lands in its place, added once. */
    // @feature:tasks.add-again
    @Test
    fun closed_after_add_another_it_only_lands() {
        chains = false
        show()
        for (save in listOf(false, true)) {
            var sent = 0
            added = { sent++ }
            dropBelow("a")
            opened()
            type("One")
            again()
            if (save) rule.onNodeWithTag("new-task-save").performClick() else rule.runOnUiThread { activity.onBackPressedDispatcher.onBackPressed() }
            step(32)
            assertNotNull("save=$save", ui.landing)
            val id = "one$save"
            rule.runOnUiThread { arrive("a", id); word(id) }
            step(3000)
            assertNull("save=$save", ui.card)
            assertNull(ui.landing)
            assertEquals("save=$save", 1, sent)
            assertFalse(ui.plusRoom!!.open)
            assertFalse(ui.plusAway)
        }
    }

    /** What's typed while the core still adds it is the next one's. */
    // @feature:tasks.add-again
    @Test
    fun letters_typed_after_add_another_are_the_next_ones() {
        chains = false
        added = {}
        show()
        dropBelow("a")
        opened()
        type("One")
        again()
        type("Two")
        assertEquals("One", ui.landing?.title)
        rule.runOnUiThread { arrive("a", "one"); word("one") }
        step(600)
        assertEquals("Two", ui.place?.title)
    }

    /** Another task added meanwhile (the notification's) isn't taken for this one, and a failed add closes the gap at once. */
    // @feature:tasks.add-drag-plus
    @Test
    fun only_its_own_adds_end_counts() {
        show()
        added = {}
        rule.runOnUiThread { ui.adds.sent() }
        dropBelow("a")
        opened()
        type("Call")
        rule.onNodeWithTag("new-task-save").performClick()
        step(16)
        val place = ui.landing!!
        rule.runOnUiThread { arrive("d", "other") }
        step(150)
        assertNull(place.id())
        assertTrue(ui.plusRoom!!.open)
        rule.runOnUiThread { ui.adds.ended(null) }
        step(400)
        assertNull(ui.landing)
        assertFalse(ui.plusRoom!!.open)
    }

    /** While the gap is still open with the card gone, a tap below it opens nothing (it would be the next row's); not for long, whatever the core says or doesn't. */
    // @feature:tasks.add-drag-plus
    @Test
    fun a_tap_on_a_row_drawn_elsewhere_opens_nothing() {
        added = {}
        show()
        dropBelow("a")
        opened()
        type("Call")
        rule.onNodeWithTag("new-task-save").performClick()
        step(100)
        // (The card gone at once: the gap is still whole.)
        rule.runOnUiThread { ui.card = null }
        step()
        assertTrue(ui.plusRoom!!.open)
        tapBelow("a")
        assertEquals(emptyList<String>(), tapped)
        var frames = 0
        while (ui.plusRoom!!.open) { step(); check(++frames < 38) { "taps wait too long" } }
        tapBelow("a")
        assertEquals(listOf("b"), tapped)
        // It comes after all: there like any other.
        rule.runOnUiThread { arrive("a", "slow") }
        step()
        step(1000)
        assertTrue(there("task-slow"))
        assertFalse(ui.plusRoom!!.open)
    }

    private fun tapBelow(id: String) {
        val at = Offset(200f, bounds("task-$id").bottom + 24f)
        rule.onNodeWithTag("tasks").performTouchInput { click(at - Offset(0f, bounds("tasks").top)) }
        step(100)
    }

    /** Every back style ends the same: the gap closed, the + back, nothing left over the list. Let back, the card stays on its place. */
    // @feature:tasks.add-drag-plus
    @Test
    fun every_back_style_ends_with_the_plus_back() {
        val styles = DevSwitches.BackCard.options.map { DevState().with(DevSwitches.BackCard, it) }
        show()
        for ((i, style) in (listOf(DevState().withoutBackStyles().with(DevSwitches.PredictiveBack, true)) + styles).withIndex()) {
            dev = style
            step()
            dropBelow("a")
            opened()
            val open = bounds("card-surface")
            swipeBack()
            rule.runOnUiThread { activity.onBackPressedDispatcher.dispatchOnBackCancelled() }
            step(1200)
            assertNotNull("style $i", ui.place)
            assertEquals("style $i: open again", open, bounds("card-surface"))
            swipeBack()
            assertTrue("style $i: under the finger", there("plus-place"))
            rule.runOnUiThread { activity.onBackPressedDispatcher.onBackPressed() }
            step(1200)
            assertNull("style $i", ui.card)
            assertNull("style $i", ui.place)
            assertFalse("style $i", ui.plusRoom!!.open)
            assertFalse("style $i", ui.plusAway)
            assertFalse("style $i", there("plus-place"))
        }
    }

    private fun swipeBack() {
        rule.runOnUiThread { activity.onBackPressedDispatcher.dispatchOnBackStarted(BackEventCompat(0f, 400f, 0f, BackEventCompat.EDGE_LEFT)) }
        for (p in 1..6) {
            rule.runOnUiThread { activity.onBackPressedDispatcher.dispatchOnBackProgressed(BackEventCompat(p * 30f, 400f, p / 10f, BackEventCompat.EDGE_LEFT)) }
            step()
        }
    }

    // @feature:tasks.add-drag-plus
    @Test
    fun a_note_pinned_and_an_empty_section_have_a_place_too() {
        parts = {
            listOf(
                ListPart("pinned", PartHead.Pinned, listOf(row("p1", plus = false)), 1),
                ListPart("none", null, listOf(row("a")), 1),
                ListPart("sec:s3", PartHead.Section("s3", "Someday", first = true, last = true, plus = true), emptyList(), 0),
            )
        }
        show()
        for ((at, spot) in listOf(
            Offset(380f, bounds("task-a").bottom) to null,
            Offset(120f, bounds("task-p1").bottom - 1f) to PlusSpot.Pinned,
            Offset(120f, bounds("section-sec:s3").center.y) to PlusSpot.Section("s3"),
        )) {
            dropAt(at)
            opened()
            val place = ui.place!!
            if (spot == null) assertTrue(place.note) else assertEquals(spot, place.spot)
            val row = place.rect()!!
            assertTrue("$spot: $row", row.height > 30f && row.width > 300f)
            goBack()
        }
    }

    // @feature:tasks.add-drag-plus
    @Test
    fun an_empty_list_has_a_place_too() {
        parts = { emptyList() }
        show()
        dropAt(Offset(120f, 300f))
        opened()
        assertTrue("${ui.place?.rect()}", ui.place!!.rect()!!.height > 30f)
        goBack()
    }

    private fun goBack() {
        rule.runOnUiThread { activity.onBackPressedDispatcher.onBackPressed() }
        step(1500)
        assertNull(ui.card)
        assertNull(ui.place)
        assertFalse(ui.plusRoom!!.open)
    }

    // @feature:tasks.add-drag-plus
    @Test
    fun with_reduced_motion_it_is_open_at_once() {
        show(motion = Motion(reduced = true))
        dropBelow("a")
        opened()
        val h = bounds("card-surface").height
        step(600)
        assertEquals(h, bounds("card-surface").height, 1f)
        type("Call")
        rule.onNodeWithTag("new-task-save").performClick()
        step(300)
        assertNull(ui.card)
        assertTrue(there("task-new1"))
        assertFalse(ui.plusRoom!!.open)
    }
}
