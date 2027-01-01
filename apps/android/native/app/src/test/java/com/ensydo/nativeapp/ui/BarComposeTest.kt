package com.ensydo.nativeapp.ui

import android.view.View
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.lucide.Plus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The bar: four places and Browse, the + above them with its tap and hold. */
class BarComposeTest : NotesComposeTest() {
    private val opened = mutableListOf<String>()
    private val picked = mutableListOf<String>()
    private var tasks = 0
    private val ui = Chrome()

    private fun show() = rule.setContent {
        EnsydoTheme {
            Box(Modifier.fillMaxSize()) {
                val scope = rememberCoroutineScope()
                BarLayer(
                    ui = ui,
                    cards = remember { BarCardState(scope) },
                    current = 0,
                    barAlpha = 1f,
                    barSink = 0f,
                    onPlace = { opened += it.value },
                    onNewTask = { tasks++ },
                    onHoldPick = { picked += it },
                    browse = {},
                )
            }
        }
    }

    private fun bounds(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot

    // @feature:views.phone-bar
    @Test
    fun fivePlacesWithThePlusAboveThem() {
        show()
        val slots = listOf("nav-slot-0", "nav-slot-1", "nav-slot-2", "nav-slot-3", "nav-browse").map(::bounds)
        slots.zipWithNext { a, b -> assertTrue("in a row", a.center.x < b.center.x) }
        val plus = bounds("new-task")
        assertTrue("above the bar", plus.bottom < slots.last().top)
        // (The slots are [Bar.inset] inside the pill.)
        val px = rule.density.density
        assertEquals("clear of the pill", Bar.plusLift.value * px, slots.last().top - Bar.inset(BarShape()).value * px - plus.bottom, 2f)
        assertTrue("over Browse, at the bar's end", plus.center.x > slots[3].right)
        for (i in 0..3) rule.onNodeWithTag("nav-slot-$i").performClick()
        assertEquals(listOf("inbox", "today", "upcoming", "habits"), opened)
        rule.onNodeWithTag("nav-browse").performClick()
        assertEquals(BarCard.Browse, ui.barCard)
    }

    private fun names() = rule.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsActions.GetTextLayoutResult) and hasAnyAncestor(hasTestTag("nav-browse") or hasTestTag("nav-slot-0") or hasTestTag("nav-slot-1") or hasTestTag("nav-slot-2") or hasTestTag("nav-slot-3")), useUnmergedTree = true).fetchSemanticsNodes()

    /** Two long names side by side at a common larger text size: clearly two words, and still larger than normal. */
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun largeTextKeepsRoomBetweenTheNames() {
        show()
        val px = rule.density.density
        names().map { it.boundsInRoot }.sortedBy { it.left }.zipWithNext { a, b -> assertTrue("${(b.left - a.right) / px} dp", b.left - a.right >= 5.5f * px) }
    }

    /** Large text: the names grow until the widest fits, all alike, and none is cut or meets the next. */
    @Test
    @Config(qualifiers = "de-w360dp-h740dp-xxhdpi", fontScale = 2f)
    fun largeTextKeepsTheNamesWholeAndApart() {
        show()
        val names = names()
        assertEquals(5, names.size)
        val drawn = names.map { n ->
            val out = mutableListOf<TextLayoutResult>()
            n.config[SemanticsActions.GetTextLayoutResult].action!!(out)
            out.single()
        }
        drawn.forEach { assertFalse("cut: ${it.layoutInput.text}", it.isLineEllipsized(0)) }
        assertEquals("one size", 1, drawn.map { it.layoutInput.style.fontSize }.toSet().size)
        names.map { it.boundsInRoot }.sortedBy { it.left }.zipWithNext { a, b -> assertTrue("apart", a.right < b.left) }
    }

    @Test
    fun aPlaceHeldOpensNoCardAndStillOpens() {
        show()
        rule.onNodeWithTag("nav-slot-1").performTouchInput {
            down(center)
            advanceEventTime(900)
            move()
        }
        rule.waitForIdle()
        assertNull(ui.barCard)
        rule.onNodeWithTag("nav-slot-1").performTouchInput { up() }
        assertEquals(listOf("today"), opened)
    }

    // @feature:tasks.add @feature:tasks.add-hold-menu
    @Test
    fun thePlusTappedMakesATaskAndHeldPicksFromItsMenu() {
        show()
        rule.onNodeWithTag("new-task").performClick()
        assertEquals(1, tasks)
        rule.onNodeWithTag("new-task").performTouchInput { down(center) }
        rule.mainClock.advanceTimeBy(600)
        rule.waitForIdle()
        assertTrue(ui.holdMenu)
        val row = ui.picks.rects.getValue("add:routine")
        val origin = bounds("new-task").topLeft
        rule.onNodeWithTag("new-task").performTouchInput { moveTo(Offset(row.center.x, row.center.y) - origin) }
        rule.waitForIdle()
        rule.onNodeWithTag("new-task").performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(listOf("add:routine"), picked)
        assertEquals(1, tasks)
    }

    /** The system takes the touch (its back gesture, a call, the screen locked): the + does nothing, pressed or held. */
    // @feature:tasks.add @feature:tasks.add-hold-menu
    @Test
    fun aCancelledPressOnThePlusAddsAndPicksNothing() {
        show()
        val plus = rule.onNodeWithTag("new-task")
        plus.performTouchInput { down(center) }
        plus.performTouchInput { cancel() }
        rule.waitForIdle()
        assertEquals(0, tasks)
        plus.performTouchInput { down(center) }
        rule.mainClock.advanceTimeBy(600)
        rule.waitForIdle()
        val row = ui.picks.rects.getValue("add:routine")
        val origin = bounds("new-task").topLeft
        plus.performTouchInput { moveTo(Offset(row.center.x, row.center.y) - origin) }
        rule.waitForIdle()
        assertEquals("add:routine", ui.picks.lit)
        plus.performTouchInput { cancel() }
        rule.waitForIdle()
        assertEquals(emptyList<String>(), picked)
        assertNull(ui.picks.lit)
        assertEquals(0, tasks)
    }

    /** The same on the bar's buttons: no place opens, nor what the finger is over in Browse. */
    // @feature:views.phone-bar
    @Test
    fun aCancelledPressOnTheBarOpensNothing() {
        show()
        for (tag in listOf("nav-slot-1", "nav-browse")) {
            rule.onNodeWithTag(tag).performTouchInput { down(center) }
            rule.onNodeWithTag(tag).performTouchInput { cancel() }
        }
        rule.waitForIdle()
        assertEquals(emptyList<String>(), opened)
        assertNull(ui.barCard)
        // Browse held, the finger on one of its rows.
        ui.onPick = { picked += it }
        val browse = rule.onNodeWithTag("nav-browse")
        browse.performTouchInput { down(center) }
        rule.mainClock.advanceTimeBy(600)
        rule.waitForIdle()
        assertEquals(BarCard.Browse, ui.barCard)
        rule.runOnIdle { ui.picks.lit = "row" }
        browse.performTouchInput { cancel() }
        rule.waitForIdle()
        assertEquals(emptyList<String>(), picked)
        assertNull(ui.picks.lit)
    }

    // @feature:tasks.add-hold-menu @feature:habits.categories
    @Test
    fun thePlusHeldOffersWhatThePageAdds() {
        ui.addHere = listOf(AddPick("add:routine", "New routine", LucidePaths.Plus) {}, AddPick("add:category", "New category", LucidePaths.Plus) {})
        show()
        rule.onNodeWithTag("new-task").performTouchInput { down(center) }
        rule.mainClock.advanceTimeBy(600)
        rule.waitForIdle()
        rule.onNodeWithTag("hold-routine", useUnmergedTree = true).assertExists()
        rule.onNodeWithTag("hold-task", useUnmergedTree = true).assertDoesNotExist()
        val row = ui.picks.rects.getValue("add:category")
        val origin = bounds("new-task").topLeft
        rule.onNodeWithTag("new-task").performTouchInput { moveTo(Offset(row.center.x, row.center.y) - origin) }
        rule.waitForIdle()
        rule.onNodeWithTag("new-task").performTouchInput { up() }
        rule.waitForIdle()
        assertEquals(listOf("add:category"), picked)
        assertEquals(0, tasks)
    }

    /**
     * With TalkBack a finger finds the page's rows through the bar's layer, which is as large as the
     * screen: until 2026-12-23 it found nothing outside the bar (1GSQVFon).
     */
    @Test
    fun aFingerFindsThePageUnderTheBar() {
        lateinit var view: View
        rule.setContent {
            view = LocalView.current
            EnsydoTheme {
                Box(Modifier.fillMaxSize()) {
                    Box(Modifier.fillMaxSize().testTag("page").clickable { })
                    BarLayer(
                        ui = ui,
                        cards = rememberCoroutineScope().let { remember { BarCardState(it) } },
                        current = 0,
                        barAlpha = 1f,
                        barSink = 0f,
                        onPlace = {},
                        onNewTask = {},
                        onHoldPick = {},
                        browse = {},
                    )
                }
            }
        }
        rule.waitForIdle()
        rule.assertTouchFinds(view, "page")
        rule.assertTouchFinds(view, "nav-slot-1")
    }
}
