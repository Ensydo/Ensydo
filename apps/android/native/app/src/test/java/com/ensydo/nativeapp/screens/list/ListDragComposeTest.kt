package com.ensydo.nativeapp.screens.list

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.PhoneTouch
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.testing.HeldStore
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DragCopyLayer
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalListDrop
import com.ensydo.nativeapp.ui.LocalRowSelection
import com.ensydo.nativeapp.ui.LocalWritten
import com.ensydo.nativeapp.ui.RowSelection
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.List
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.core.UndoToast
import com.ensydo.nativeapp.ui.UndoHost
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** A row dragged on a list's page (the web's drag): held, it lifts; moved and let go, it drops. */
// A phone's window: on a smaller one the rows are where a drag scrolls the page.
@Config(qualifiers = "w412dp-h915dp-mdpi")
class ListDragComposeTest : NotesComposeTest() {
    private val store = HeldStore()
    private val drops = mutableListOf<Pair<String, DropSlot>>()
    private var shown by mutableStateOf(sampleList)
    // The core's answer to a drop, as the app shows it: its toast, and an Undo pressed.
    private var toast by mutableStateOf<UndoToast?>(null)
    private val undone = mutableListOf<UndoToast>()

    /** Something over the page while Browse is open for the drag, as Browse is. */
    private var cover = false
    private lateinit var state: LazyListState
    private lateinit var view: View

    private fun show(ui: Chrome = Chrome(), height: Dp = Dp.Unspecified, selection: RowSelection = RowSelection()) = rule.setContent {
        view = LocalView.current
        PhoneTouch { EnsydoTheme {
            CompositionLocalProvider(LocalListDrop provides ui.listDrop, LocalRowSelection provides selection, LocalWritten provides store::written) {
                Box(Modifier.fillMaxSize().testTag("screen").heightIn(max = height).background(LocalColors.current.background)) {
                    ListContent(
                        ScreenState.Ready(shown),
                        emptySet(),
                        ui,
                        PageHead("Work", LucidePaths.List, LocalColors.current.foreground),
                        "route-list",
                        rememberLazyListState().also { state = it },
                        {}, { _, _ -> }, {}, {}, {}, {}, {},
                        onDrop = { id, slot -> drops += id to slot },
                    )
                    if (cover && ui.listDrop.browsing) Box(Modifier.fillMaxSize().background(Color.Magenta))
                    DragCopyLayer(ui.listDrop)
                    UndoHost(toast, { undone += it }, {})
                }
            }
        } }
    }

    // @feature:tasks.move
    @Test
    fun aRowHeldAndMovedDownDropsIntoASectionBelow() {
        show()
        rule.waitForIdle()
        val headingWas = rule.onNode(hasTestTag("section-sec:s1") and inSight).getUnclippedBoundsInRoot().top
        rule.onNodeWithTag("task-n1").performTouchInput {
            down(Offset(300f, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, 60f))
            moveBy(Offset(0f, 60f))
        }
        rule.waitForIdle()
        // The rows make room where it would drop (dZMelzwY): the heading it passed moves up into
        // its place; no line.
        rule.onNodeWithTag("drop-line").assertDoesNotExist()
        assertTrue("the heading moved up behind it", rule.onNode(hasTestTag("section-sec:s1") and inSight).getUnclippedBoundsInRoot().top < headingWas - 20.dp)
        rule.onNodeWithTag("task-n1").performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(1, drops.size)
        assertEquals("n1", drops[0].first)
        assertTrue(drops[0].second.part, drops[0].second.part.startsWith("sec:"))
    }

    /** The sample list once the core has [id], of its first rows, at [slot]. */
    private fun after(id: String, slot: DropSlot): ListModel {
        val row = sampleList.parts.first { it.key == "none" }.rows.single { it.task.id == id }
        return sampleList.copy(
            parts = sampleList.parts.map { p ->
                val rows = p.rows.filter { it.task.id != id }
                if (p.key != slot.part) return@map p.copy(rows = rows)
                val at = if (slot.end) rows.size else rows.indexOfFirst { it.task.id == slot.before }.coerceAtLeast(0)
                p.copy(rows = rows.take(at) + row + rows.drop(at))
            },
        )
    }

    /** A store that takes 3 seconds to write the drop: the row stays where it was dropped, and is there after (8nq2R9Xq). */
    // @feature:tasks.move
    @Test
    fun aDroppedRowStaysUntilASlowStoreHasIt() {
        store.hold()
        show()
        rule.waitForIdle()
        fun top() = rule.onNode(hasTestTag("task-n1") and inSight).getUnclippedBoundsInRoot().top.value
        val was = top()
        rule.onNodeWithTag("task-n1").performTouchInput {
            down(Offset(300f, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, 60f))
            moveBy(Offset(0f, 60f))
            up()
        }
        rule.waitForIdle()
        val (id, slot) = drops.single()
        rule.mainClock.advanceTimeBy(3_000)
        rule.waitForIdle()
        val held = top()
        assertTrue("jumped back to $was: $held", held > was + 20f)
        store.answer()
        shown = after(id, slot)
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(3_000)
        rule.waitForIdle()
        assertEquals(held, top(), 1f)
    }

    /** The rows keep the room they made until the new order comes, then stand still: no glide back and forth (dZMelzwY). */
    // @feature:tasks.move
    @Test
    fun aDropLandsWithoutABounce() {
        show()
        rule.waitForIdle()
        rule.onNodeWithTag("task-n1").performTouchInput {
            down(Offset(300f, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, 60f))
            moveBy(Offset(0f, 60f))
        }
        rule.waitForIdle()
        fun top(tag: String) = rule.onNode(hasTestTag(tag) and inSight).getUnclippedBoundsInRoot().top.value
        rule.mainClock.autoAdvance = false
        // The row itself goes from the finger to its new place and never back to its old one.
        val path = mutableListOf(top("task-n1"))
        rule.onNodeWithTag("task-n1").performTouchInput { up() }
        path += top("task-n1")
        val (id, slot) = drops.single()
        val was = listOf("section-sec:s1", "task-a1", "task-a2").associateWith { top(it) }
        repeat(40) { frame ->
            // The core answers a few frames later.
            if (frame == 4) {
                shown = after(id, slot)
            }
            rule.mainClock.advanceTimeByFrame()
            for ((tag, y) in was) assertEquals("$tag in frame $frame", y, top(tag), 1f)
            path += top("task-n1")
        }
        val end = path.last()
        path.zipWithNext().forEachIndexed { frame, (a, b) ->
            assertTrue("nearer its place in frame $frame: $path", kotlin.math.abs(b - end) <= kotlin.math.abs(a - end) + 1f)
        }
        // (Its old place is on the other side of the gap from the finger.)
        val between = minOf(path.first(), end) - 1f..maxOf(path.first(), end) + 1f
        path.forEachIndexed { frame, y -> assertTrue("on its way in frame $frame: $path", y in between) }
        // It glides there, rather than being there at once.
        assertTrue("$path", kotlin.math.abs(path[1] - end) > 2f)
    }

    private fun long(n: Int) = sampleList.copy(
        parts = listOf(ListPart("none", null, (0 until n).map { PartRow(com.ensydo.nativeapp.TaskRow("r$it", "Row $it", false, "work"), 0) }, n)),
    )

    /** Completed, offered while a task is dragged, closes its room after the drop: at the list's end nothing jumps down by it (1SXsBHPp). */
    // @feature:tasks.move
    @Test
    fun aDropAtTheEndOfAListDoesNotJump() {
        shown = long(40)
        show()
        rule.waitForIdle()
        rule.runOnUiThread { state.dispatchRawDelta(10_000f) }
        rule.waitForIdle()
        rule.onNodeWithTag("task-r32").performTouchInput {
            down(Offset(300f, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, 40f))
            moveBy(Offset(0f, 40f))
        }
        rule.waitForIdle()
        rule.runOnUiThread { state.dispatchRawDelta(10_000f) }
        rule.waitForIdle()
        rule.onNodeWithTag("complete-drop").assertExists()
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("task-r32").performTouchInput { up() }
        val slot = drops.single().second
        val path = mutableListOf(place("task-r30"))
        repeat(60) { at ->
            if (at == 4) {
                val all = long(40).parts.single()
                val row = all.rows[32]
                val rest = all.rows - row
                val to = if (slot.end) rest.size else rest.indexOfFirst { it.task.id == slot.before }
                shown = long(40).copy(parts = listOf(all.copy(rows = rest.take(to) + row + rest.drop(to))))
            }
            frame()
            path += place("task-r30")
        }
        rule.onNodeWithTag("complete-drop").assertDoesNotExist()
        val way = path.last() - path.first()
        assertTrue("the room closed: $path", way > 20f)
        assertTrue("in steps: $path", path.zipWithNext { x, y -> y - x }.max() < way / 2)
    }

    /** A frame, and what the main thread has queued (the paused clock doesn't run it). */
    private fun frame() {
        rule.mainClock.advanceTimeByFrame()
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
    }

    private fun place(tag: String) = rule.onNodeWithTag(tag).getUnclippedBoundsInRoot().top.value

    /** Put back where it was, no new order comes: scrolled right after, the row stays among its neighbours. */
    // @feature:tasks.move
    @Test
    fun aRowPutBackAtItsPlaceScrollsWithItsNeighbours() {
        shown = long(30)
        show(height = 400.dp)
        rule.waitForIdle()
        val apart = place("task-r3") - place("task-r2")
        rule.onNodeWithTag("task-r3").performTouchInput {
            down(Offset(300f, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, 40f))
            moveBy(Offset(0f, -38f))
            up()
        }
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("screen").performTouchInput {
            down(Offset(300f, 380f))
            repeat(12) { moveBy(Offset(0f, -10f), delayMillis = 16) }
            advanceEventTime(200)
            up()
        }
        val seen = mutableListOf<Float>()
        repeat(80) {
            frame()
            seen += place("task-r3") - place("task-r2")
        }
        // (Its first frames are the glide back from the finger.)
        assertTrue("$apart, seen $seen", seen.drop(20).all { kotlin.math.abs(it - apart) < 1f })
    }

    /** Dragged until its old place has scrolled off, the row is still drawn once let go, and stands in the gap. */
    // @feature:tasks.move
    @Test
    fun aRowDraggedFarStandsInTheGapUntilTheNewOrder() {
        shown = long(120)
        show(height = 700.dp)
        rule.waitForIdle()
        val h = place("task-r2") - place("task-r1")
        rule.onNodeWithTag("task-r1").performTouchInput {
            down(Offset(300f, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, 15f))
        }
        rule.waitForIdle()
        // (At the edge the list scrolls on and on: never idle.)
        rule.mainClock.autoAdvance = false
        val far = with(rule.density) { (rule.onNodeWithTag("screen").getUnclippedBoundsInRoot().bottom - 10.dp - place("task-r1").dp).toPx() }
        rule.onNodeWithTag("task-r1").performTouchInput { moveBy(Offset(0f, far - 20f)) }
        repeat(120) { frame() }
        rule.onNodeWithTag("task-r2").assertDoesNotExist()
        // Off the edge, so the list stands still.
        rule.onNodeWithTag("task-r1").performTouchInput { moveBy(Offset(0f, -300f)) }
        repeat(20) { frame() }
        rule.onNodeWithTag("task-r1").performTouchInput { up() }
        val before = drops.single().second.before!!
        repeat(25) {
            frame()
            rule.onNodeWithTag("task-r1").assertExists()
        }
        assertEquals("right above the row it was dropped before", place("task-$before") - h, place("task-r1"), 1.5f)
    }

    /** Lifts r[row] of a long list and holds it [y] below the screen's top a while; the first row shown then. */
    private fun heldAt(row: Int, y: Dp): Int {
        rule.onNodeWithTag("task-r$row").performTouchInput {
            down(Offset(300f, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, 15f))
        }
        rule.mainClock.autoAdvance = false
        val by = with(rule.density) { (y - place("task-r$row").dp).toPx() } - 35f
        rule.onNodeWithTag("task-r$row").performTouchInput { moveBy(Offset(0f, by)) }
        repeat(60) { frame() }
        val first = state.firstVisibleItemIndex
        rule.onNodeWithTag("task-r$row").performTouchInput { cancel() }
        repeat(30) { frame() }
        rule.mainClock.autoAdvance = true
        return first
    }

    /** The bar floats over the page's bottom: held above it (and above Quick edit there), the list scrolls (hkuvXXNi). */
    // @feature:tasks.drag-reorder
    @Test
    fun aRowHeldAboveTheBarScrollsTheList() {
        shown = long(60)
        val ui = Chrome()
        show(ui)
        rule.waitForIdle()
        val bottom = rule.onNodeWithTag("screen").getUnclippedBoundsInRoot().bottom
        with(rule.density) { ui.listDrop.browseSlot = Rect(0f, (bottom - 88.dp).toPx(), 10f, (bottom - 22.dp).toPx()) }
        val before = state.firstVisibleItemIndex
        assertEquals("in the middle it stands still", before, heldAt(3, bottom / 2))
        assertTrue("above Quick edit", heldAt(3, bottom - 88.dp - 76.dp) > before)
    }

    // @feature:tasks.drag-reorder
    @Test
    fun aRowHeldUnderTheHeaderScrollsTheListBack() {
        shown = long(60)
        show()
        rule.waitForIdle()
        rule.runOnIdle { runBlocking { state.scrollToItem(30) } }
        rule.waitForIdle()
        val before = state.firstVisibleItemIndex
        assertTrue("scrolled back from $before", heldAt(before + 4, 80.dp) < before)
    }

    /** Browse covers the page the row is on: the row is drawn over it, just above the finger (hkuvXXNi). */
    // @feature:tasks.move
    @Test
    fun aRowDraggedOntoBrowseIsDrawnOverItAboveTheFinger() {
        cover = true
        val ui = Chrome()
        ui.listDrop.browseSlot = Rect(0f, 0f, 1e5f, 1e5f)
        show(ui)
        rule.onNodeWithTag("task-n1").performTouchInput {
            down(Offset(centerX, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, 200f))
        }
        rule.waitForIdle()
        assertEquals("on the page it's the row itself", null, ui.listDrop.copy)
        rule.runOnIdle { ui.listDrop.open() }
        rule.waitForIdle()
        val copy = ui.listDrop.copy!!
        val finger = copy.place.y + copy.rise + 20f
        assertTrue("above the finger", copy.place.y + copy.picture.size.height < finger)
        lateinit var seen: Bitmap
        rule.runOnIdle {
            seen = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
            view.draw(Canvas(seen))
        }
        val magenta = Color.Magenta.toArgb()
        val x = seen.width / 2
        assertTrue("the row, not what covers the page", seen.getPixel(x, (copy.place.y + copy.picture.size.height / 2).toInt()) != magenta)
        assertEquals("what's under the finger shows", magenta, seen.getPixel(x, finger.toInt()))
        // Browse closed under the drag (Back): it goes back under the finger, not at a jump.
        rule.mainClock.autoAdvance = false
        fun drawn(from: Float) = generateSequence {
            frame()
            ui.listDrop.copy?.place?.y
        }.take(80).toList().also { path ->
            assertTrue("$from, $path", path.size > 3 && (listOf(from) + path).zipWithNext().all { (a, b) -> kotlin.math.abs(a - b) < 40f })
        }
        val under = finger - 20f
        rule.runOnIdle { ui.listDrop.closed() }
        assertEquals(under, drawn(copy.place.y).last(), 2f)
        assertEquals(null, ui.listDrop.copy)
        // Over Browse again and let go on nothing: from there to its place, still over Browse.
        rule.runOnIdle { ui.listDrop.open() }
        repeat(30) { frame() }
        val high = ui.listDrop.copy!!.place.y
        assertTrue(high < under - 10f)
        rule.onNodeWithTag("task-n1").performTouchInput { up() }
        drawn(high)
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals(null, ui.listDrop.copy)
    }

    /** Held still near the bar to select it: the list stands still too, and nothing is dropped. */
    // @feature:tasks.drag-reorder
    @Test
    fun aRowHeldStillNearTheBarIsSelected() {
        shown = long(60)
        val held = mutableListOf<String>()
        show(selection = RowSelection(hold = { held += it }))
        rule.waitForIdle()
        val bottom = rule.onNodeWithTag("screen").getUnclippedBoundsInRoot().bottom.value
        val row = (1..59).last { rule.onAllNodesWithTag("task-r$it").fetchSemanticsNodes().isNotEmpty() && place("task-r$it") < bottom - 180f }
        rule.onNodeWithTag("task-r$row").performTouchInput {
            down(Offset(300f, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, 2f))
        }
        rule.mainClock.autoAdvance = false
        repeat(40) { frame() }
        assertEquals(0, state.firstVisibleItemIndex)
        rule.onNodeWithTag("task-r$row").performTouchInput { up() }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals(listOf("r$row"), held)
        assertTrue(drops.isEmpty())
    }

    /**
     * A finger that scrolls slowly stays on the row it touched, which moves along under it: past the
     * long-press timeout that's still a scroll, not a hold (nothing lifts, drops or is selected).
     */
    // @feature:tasks.move
    @Test
    @Config(qualifiers = "w320dp-h470dp-mdpi")
    fun aListScrolledVerySlowlyLiftsNoRow() {
        val held = mutableListOf<String>()
        show(height = 260.dp, selection = RowSelection(hold = { held += it }))
        rule.waitForIdle()
        val was = rule.onNodeWithTag("task-n1").getUnclippedBoundsInRoot().top
        val x = 300f
        val y = with(rule.density) { was.toPx() } + 20f
        rule.onNodeWithTag("screen").performTouchInput {
            down(Offset(x, y))
            repeat(80) { moveBy(Offset(0f, -1f), delayMillis = 16) }
            advanceEventTime(viewConfiguration.longPressTimeoutMillis)
        }
        rule.waitForIdle()
        val now = rule.onNodeWithTag("task-n1").getUnclippedBoundsInRoot().top
        assertTrue("the list scrolled: $was to $now", now < was - 15.dp)
        rule.onNodeWithTag("screen").performTouchInput { up() }
        rule.waitForIdle()
        assertTrue("nothing dropped: $drops", drops.isEmpty())
        assertTrue("nothing selected: $held", held.isEmpty())
    }

    /** Held, moved down by [rows] rows' heights and let go. */
    private fun drag(tag: String, rows: Float) {
        rule.waitForIdle()
        val h = with(rule.density) { rule.onNodeWithTag(tag).getUnclippedBoundsInRoot().let { it.bottom - it.top }.toPx() }
        rule.onNodeWithTag(tag).performTouchInput {
            down(Offset(centerX, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            repeat(6) { moveBy(Offset(0f, rows * h / 6)) }
        }
        rule.waitForIdle()
        rule.onNodeWithTag(tag).performTouchInput { up() }
        rule.waitForIdle()
    }

    // @feature:tasks.pin
    @Test
    fun aRowDraggedUpGoesIntoPinned() {
        show()
        drag("task-n1", -2.5f)
        assertEquals(listOf("n1" to "pinned"), drops.map { it.first to it.second.part })
    }

    // @feature:tasks.pin
    @Test
    fun aPinnedRowDraggedDownGoesOutOfPinned() {
        show()
        drag("task-p1", 4f)
        assertEquals("p1", drops.single().first)
        assertTrue(drops.toString(), drops.single().second.part != "pinned")
    }

    // @feature:tasks.drag-reorder
    @Test
    fun oneOfTheSelectedDraggedTakesTheOthersAlong() {
        show(selection = RowSelection(picked = setOf("a1", "n1", "a3")))
        drag("task-n1", 2f)
        assertEquals(listOf("a1", "a3"), drops.single().second.with)
        // One that isn't selected goes alone.
        drops.clear()
        drag("task-p1", 4f)
        assertEquals(emptyList<String>(), drops.single().second.with)
    }

    /** Into another section it's still a subtask there: the page takes the drop, the core says so. */
    // @feature:tasks.unnest
    @Test
    fun aSubtaskDraggedIntoAnotherSectionDropsThere() {
        // (Without the parts above, so the finger stays off the edge that scrolls the list.)
        shown = sampleList.copy(parts = sampleList.parts.filter { it.key.startsWith("sec:") })
        show()
        drag("task-a2", 3f)
        assertEquals(listOf("a2" to "sec:s2"), drops.map { it.first to it.second.part })
    }

    // @feature:tasks.move
    @Test
    fun aRowHeldOnBrowseMovesOntoTheListLitThere() = ontoBrowse("n1")

    /** Into another list a subtask is a task of its own (the web's drop on a sidebar list). */
    // @feature:tasks.move
    @Test
    fun aSubtaskHeldOnBrowseMovesOntoTheListLitThere() = ontoBrowse("a2")

    private fun ontoBrowse(id: String) {
        val moves = mutableListOf<Pair<String, String>>()
        val ui = Chrome()
        ui.listDrop.onMove = { task, list -> moves += task to list }
        // Browse's button and, once Browse is open, another list's row: everywhere, for the test.
        ui.listDrop.browseSlot = Rect(0f, 0f, 1e5f, 1e5f)
        show(ui)
        rule.onNodeWithTag("task-$id").performTouchInput {
            down(Offset(centerX, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, 60f))
        }
        rule.waitForIdle()
        // On Browse's button the list takes no drop.
        rule.onNodeWithTag("drop-line").assertDoesNotExist()
        assertTrue(ui.listDrop.onSlot)
        // App opens Browse after the dwell; its rows register as it lays them out.
        rule.runOnIdle {
            ui.listDrop.open()
            ui.picks.rects["list:other"] = Rect(0f, 0f, 1e5f, 1e5f)
        }
        rule.onNodeWithTag("task-$id").performTouchInput { moveBy(Offset(0f, 20f)) }
        rule.waitForIdle()
        assertEquals("list:other", ui.picks.lit)
        rule.onNodeWithTag("task-$id").performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(listOf(id to "other"), moves)
        assertTrue(drops.isEmpty())
        assertEquals(null, ui.picks.lit)
    }

    /**
     * [sampleList]'s sections, This week with a fourth task after a3: a2 (under a1) can go between
     * a3 and it (high enough on the screen that the list doesn't scroll under the finger).
     */
    private fun withA4() {
        shown = sampleList.copy(
            parts = sampleList.parts.filter { it.key.startsWith("sec:") }.map { p ->
                if (p.key == "sec:s1") p.copy(rows = p.rows + PartRow(TaskRow("a4", "Print the badges", false, "work"), 0), open = 3) else p
            },
        )
    }

    /** A subtask held and dragged down between two tasks goes out of its parent there, with the toast and its Undo. */
    // @feature:tasks.unnest
    @Test
    fun aSubtaskDraggedBetweenTwoTasksGoesOutOfItsParent() {
        withA4()
        show()
        rule.waitForIdle()
        val h = with(rule.density) { rule.onNodeWithTag("task-a2").getUnclippedBoundsInRoot().let { it.bottom - it.top }.toPx() }
        rule.onNodeWithTag("task-a2").performTouchInput {
            down(Offset(centerX, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            // Down past a3, a row and a half.
            repeat(6) { moveBy(Offset(0f, h / 4)) }
        }
        rule.waitForIdle()
        rule.onNodeWithTag("task-a2").performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(listOf("a2" to DropSlot("sec:s1", "a4", drops.single().second.y)), drops)
        // The core answers with its toast; Undo puts it back.
        rule.runOnIdle { toast = UndoToast(7, "unnested", 1) }
        rule.onNodeWithText("No longer a subtask").assertExists()
        rule.onNodeWithTag("undo-toast-undo").performClick()
        rule.waitForIdle()
        assertEquals(listOf(7L), undone.map { it.undo })
    }

    /** Held and let go where it was, or moved only a little, a subtask stays one: nothing drops (the web's `staysNested`). */
    // @feature:tasks.unnest
    @Test
    fun aSubtaskHeldAndLetGoInPlaceStaysASubtask() {
        withA4()
        show()
        rule.waitForIdle()
        rule.onNodeWithTag("task-a2").performTouchInput {
            down(Offset(centerX, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            // Past the touch slop: a drag, not a hold that selects.
            moveBy(Offset(0f, 16f))
        }
        rule.waitForIdle()
        rule.onNodeWithTag("task-a2").performTouchInput { up() }
        rule.waitForIdle()
        assertTrue("nothing dropped: $drops", drops.isEmpty())
    }

    /** On Completed, offered at the end while an open task is dragged (the web's `CompleteDrop`), it's checked off, with the others selected. */
    // @feature:tasks.complete
    @Test
    fun aRowDroppedOnCompletedIsCheckedOff() {
        val alone = ontoCompleted("a1", picked = emptySet())
        assertFalse(alone)
        rule.onNodeWithTag("complete-drop").assertDoesNotExist()
    }

    /** One of several selected takes them along (App asks for the picks); a subtask goes alone. */
    // @feature:tasks.selection
    @Test
    fun oneOfTheSelectedDroppedOnCompletedTakesTheOthersASubtaskNone() {
        assertFalse(ontoCompleted("a3", picked = setOf("a1", "a3")))
    }

    // @feature:tasks.selection
    @Test
    fun aSelectedSubtaskDroppedOnCompletedGoesAlone() {
        assertTrue(ontoCompleted("a2", picked = setOf("a1", "a2")))
    }

    /** Drags [id] onto the offered Completed; whether it went alone. */
    private fun ontoCompleted(id: String, picked: Set<String>): Boolean {
        // (One section, so Completed is in sight and the finger stays off the edge that scrolls the list.)
        shown = sampleList.copy(parts = sampleList.parts.filter { it.key == "sec:s1" })
        val ui = Chrome()
        val done = mutableListOf<Triple<String, String, Boolean>>()
        ui.listDrop.onQuick = { task, key -> done += Triple(task, key, ui.listDrop.alone) }
        show(ui, selection = RowSelection(picked = picked))
        rule.waitForIdle()
        rule.onNodeWithTag("complete-drop").assertDoesNotExist()
        val from = place("task-$id")
        rule.onNodeWithTag("task-$id").performTouchInput {
            down(Offset(centerX, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, 30f))
        }
        rule.waitForIdle()
        val box = rule.onNodeWithTag("complete-drop").getUnclippedBoundsInRoot()
        val by = with(rule.density) { ((box.top + box.bottom) / 2 - from.dp).toPx() } - 50f
        rule.onNodeWithTag("task-$id").performTouchInput { moveBy(Offset(0f, by)) }
        rule.waitForIdle()
        rule.onNodeWithTag("task-$id").performTouchInput { up() }
        rule.waitForIdle()
        assertTrue("no move: $drops", drops.isEmpty())
        val (task, key, alone) = done.single()
        assertEquals(id to "done", task to key)
        return alone
    }

    // The step out of Pinned only unpins: a drop would take it out of its section (hkuvXXNi).
    // @feature:tasks.drag-reorder
    @Test
    fun aStepOutOfPinnedIsAnUnpinForTheCore() {
        val unpin = AppViewModel.dropEvent("p", "l1", UNPINS, 5)
        assertEquals(listOf("pin", """["p"]"""), listOf(unpin.getString("event"), unpin.getJSONArray("ids").toString()))
        val drop = AppViewModel.dropEvent("p", "l1", DropSlot("sec:s1", "a1", 0), 5)
        assertEquals(listOf("drop", "sec:s1", "a1"), listOf(drop.getString("event"), drop.getString("part"), drop.getJSONObject("place").getString("before")))
    }
}
