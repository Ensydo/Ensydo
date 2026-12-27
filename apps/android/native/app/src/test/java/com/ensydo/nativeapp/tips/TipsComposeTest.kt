package com.ensydo.nativeapp.tips

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.screens.settings.SettingsModel
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.Plus
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The one-time tips' bubble (tips/TipHost.kt) and Settings › Help's tip cards: a due tip shows
 * at its button once the screen is calm, Got it makes it seen, a touch elsewhere snoozes it, Try it
 * leaves Settings and points at the button; every step is the core's `tips` event.
 */
class TipsComposeTest : NotesComposeTest() {
    private val sent = mutableListOf<JSONObject>()
    private fun events() = sent.map { it.getString("event") + (if (it.has("id")) ":" + it.getString("id") else "") }

    @Before
    fun attach() {
        Tips.clear()
        Tips.attach { build -> sent += build(); true }
    }

    @After
    fun detach() = Tips.clear()

    private fun app(busy: Boolean = false, inSettings: () -> Boolean = { false }, onLeave: () -> Unit = {}) = rule.setContent {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().tipTouches()) {
                Box(Modifier.align(Alignment.Center).size(200.dp, 48.dp).tipAnchor(Tips.TASK).testTag("row"))
                Box(Modifier.align(Alignment.TopStart).padding(8.dp).size(48.dp).testTag("elsewhere"))
                Box(Modifier.align(Alignment.BottomEnd).padding(16.dp).size(56.dp).tipAnchor(Tips.PLUS))
                TipHost(busy, inSettings(), onLeave = onLeave, onAll = {})
            }
        }
    }

    // @feature:onboarding.tips
    @Test
    fun aDueTipShowsAtItsButtonOnceCalmAndGotItMakesItSeen() {
        app()
        rule.runOnIdle { Tips.answer(listOf("swipe"), allowed = true) }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(2_000)
        await { count("tip") == 1 }
        rule.onNodeWithTag("tip-text", useUnmergedTree = true).assertTextEquals("Swipe a task in a list to the right: –. To the left: –.")
        assertEquals(listOf("start", "shown:swipe"), events())
        rule.onAllNodes(hasTestTag("tip-ok") and inSight)[0].performClick()
        await { count("tip") == 0 }
        assertEquals(listOf("start", "shown:swipe", "learned:swipe"), events())
        assertTrue("never due again here", Tips.due.isEmpty())
    }

    // @feature:onboarding.tips
    @Test
    fun aTipShownBeforeTheScreenDrawsAtItsButton() {
        Tips.answer(listOf("add-drag"), allowed = true)
        Tips.show("add-drag")
        app()
        await { count("tip") == 1 }
        val tip = rule.onNodeWithTag("tip").fetchSemanticsNode().boundsInRoot
        assertTrue("on screen, at +: $tip", tip.top > 0f && tip.left >= 0f)
    }

    // @feature:onboarding.tips
    @Test
    fun noBubbleWhileBusyOrNotAllowed() {
        app(busy = true)
        rule.runOnIdle { Tips.answer(listOf("swipe"), allowed = true) }
        rule.mainClock.advanceTimeBy(3_000)
        rule.waitForIdle()
        assertEquals(0, count("tip"))
        rule.runOnIdle { Tips.answer(listOf("swipe"), allowed = false) }
        rule.mainClock.advanceTimeBy(3_000)
        assertEquals(listOf("start"), events())
    }

    // @feature:onboarding.tips
    @Test
    fun aTouchElsewherePutsItAwaySnoozed() {
        app()
        rule.runOnIdle { Tips.answer(listOf("add-drag"), allowed = true) }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(2_000)
        await { count("tip") == 1 }
        rule.onNodeWithTag("elsewhere").performClick()
        await { count("tip") == 0 }
        assertEquals(listOf("start", "shown:add-drag", "hidden:add-drag"), events())
    }

    // @feature:onboarding.help-tips
    @Test
    fun tryItLeavesSettingsAndPointsAtTheButton() {
        var settings by mutableStateOf(true)
        var left = 0
        rule.setContent {
            EnsydoTheme {
                Box(Modifier.fillMaxSize().tipTouches()) {
                    if (settings) LazyColumn(Modifier.fillMaxSize().testTag("help")) { helpTips() }
                    Box(Modifier.align(Alignment.BottomEnd).padding(16.dp).size(56.dp).tipAnchor(Tips.PLUS).testTag("plus"))
                    TipHost(false, settings, onLeave = {
                        left++
                        settings = false
                    }, onAll = {})
                }
            }
        }
        rule.onNodeWithTag("help").performScrollToNode(hasTestTag("help-try-quick-add"))
        rule.onAllNodes(hasTestTag("help-try-quick-add") and inSight)[0].performClick()
        await { count("tip") == 1 }
        assertEquals(1, left)
        rule.onNodeWithTag("tip-text", useUnmergedTree = true).assertTextEquals(
            "Dates, repeats, tags, priority and list are read from the title: “Call Anna tomorrow 5pm #phone !high ~Work”, “Yoga every monday”.",
        )
        assertEquals("its tip counts as learned", listOf("start", "learned:quick-add"), events())
        // Asked for: Got it adds nothing to snooze, and a touch elsewhere neither.
        rule.onAllNodes(hasTestTag("tip-ok") and inSight)[0].performClick()
        await { count("tip") == 0 }
        assertNull(Tips.current)
    }

    // @feature:onboarding.tips @feature:settings.tips-reset
    @Test
    fun showAllTipsAgainIsTheCoresReset() {
        val e = Tips.resetEvent(42)
        assertEquals("tips", e.getString("feature"))
        assertEquals("reset", e.getString("event"))
        assertEquals(42L, e.getLong("now"))
    }

    // @feature:onboarding.tips
    @Test
    fun tipsSwitchedOffPutTheBubbleAwayAtOnceAndTheCoreAnswersAgain() {
        var synced by mutableStateOf(SettingsModel())
        Tips.answer(listOf("add-drag"), allowed = true)
        Tips.show("add-drag")
        rule.setContent {
            CompositionLocalProvider(LocalSynced provides synced) {
                EnsydoTheme {
                    Box(Modifier.fillMaxSize()) {
                        Box(Modifier.align(Alignment.BottomEnd).padding(16.dp).size(56.dp).tipAnchor(Tips.PLUS))
                        TipHost(busy = false, inSettings = false, onLeave = {}, onAll = {})
                    }
                }
            }
        }
        await { count("tip") == 1 }
        // The switch in Settings › Help writes the settings record, not a tips event.
        rule.runOnIdle { synced = synced.copy(tips = false) }
        await { count("tip") == 0 }
        assertFalse(Tips.allowed)
        assertEquals("put away, not snoozed; the core answers again", listOf("start", "shown:add-drag", "settings"), events())
        // A tip seen on another device (a sync pull): the core answers again too.
        rule.runOnIdle { synced = synced.copy(tips = true, tipsSeen = setOf("swipe")) }
        rule.waitForIdle()
        assertEquals(listOf("start", "shown:add-drag", "settings", "settings"), events())
    }

    // @feature:onboarding.tips @feature:settings.tips-reset
    @Test
    fun aTipLearnedTeachesAgainAfterShowAllTipsAgainAndForTheNextAccount() {
        Tips.learned("swipe")
        Tips.learned("swipe")
        Tips.slow("swipe")
        assertEquals("told once", listOf("start", "learned:swipe"), events())
        Tips.reset()
        Tips.slow("swipe")
        Tips.learned("swipe")
        assertEquals(listOf("start", "learned:swipe", "slow:swipe", "learned:swipe"), events())
        Tips.detach()
        Tips.attach { build -> sent += build(); true }
        Tips.learned("swipe")
        assertEquals(listOf("start", "learned:swipe", "slow:swipe", "learned:swipe", "start", "learned:swipe"), events())
    }

    // @feature:onboarding.tips
    @Test
    fun aTryItWhileTipsAreOffStaysAndATipUnseenElsewhereTeachesAgain() {
        Tips.follow(on = false, seen = emptySet())
        // A Help card's Try it with tips off: the tip it marks seen comes back by the record.
        Tips.answer(listOf("add-drag"), allowed = false)
        Tips.show("add-drag")
        Tips.follow(on = false, seen = setOf("add-drag"))
        assertEquals("still pointing", "add-drag", Tips.current?.id)
        // Learned here, then Show all tips again on another device empties tipsSeen.
        Tips.learned("swipe")
        Tips.follow(on = true, seen = setOf("add-drag", "swipe"))
        Tips.follow(on = true, seen = emptySet())
        sent.clear()
        Tips.learned("swipe")
        assertEquals(listOf("learned:swipe"), events())
    }

    // @feature:onboarding.tips
    @Test
    fun aListScrollingUnderAWaitingTipWritesNoState() {
        Tips.answer(listOf("swipe"), allowed = true)
        Tips.window = Rect(0f, 0f, 400f, 800f)
        val rows = List(5) { Any() }
        fun at(i: Int, dy: Float) = Rect(0f, i * 50f + dy, 400f, i * 50f + 48f + dy)
        rows.forEachIndexed { i, r -> Tips.place(Tips.TASK, r, at(i, 0f)) }
        val tick = Tips.anchorTick
        for (dy in 1..10) rows.forEachIndexed { i, r -> Tips.place(Tips.TASK, r, at(i, dy.toFloat())) }
        assertEquals("rows moving in sight don't wake the wait", tick, Tips.anchorTick)
        rows.forEach { Tips.forget(Tips.TASK, it) }
        assertEquals("the last row gone: looked at again", tick + 1, Tips.anchorTick)
    }

    /** A card's add field with [SubtaskAddField]'s anchor, [there] or still to come. */
    private fun card(there: () -> Boolean = { true }, covered: () -> Boolean = { false }, under: () -> Unit = {}) = rule.setContent {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().tipTouches()) {
                Box(Modifier.fillMaxSize().clickable { under() })
                if (there()) Box(Modifier.align(Alignment.Center).size(200.dp, 36.dp).tipAnchor(Tips.SUBTASK).testTag("field"))
                Box(Modifier.align(Alignment.TopStart).padding(8.dp).size(48.dp).testTag("elsewhere"))
                TipHost(busy = true, inSettings = false, onLeave = {}, onAll = {}, covered = covered())
            }
        }
    }

    // @feature:onboarding.tips
    @Test
    fun theFirstSubtaskSaysWhatOneIsAtItsFieldOverTheCard() {
        card()
        rule.runOnIdle { Tips.explain(Tips.EXPLAIN_SUBTASK, "t1") }
        assertEquals(listOf("start", "explain:explain-subtask"), events())
        assertEquals("t1", sent.last().getString("task"))
        rule.waitForIdle()
        assertEquals("the core's word first", 0, count("tip"))
        rule.runOnIdle { Tips.answer(emptyList(), allowed = false, explain = Tips.EXPLAIN_SUBTASK) }
        await { count("tip") == 1 }
        val tip = rule.onNodeWithTag("tip").fetchSemanticsNode().boundsInRoot
        val field = rule.onNodeWithTag("field").fetchSemanticsNode().boundsInRoot
        // Under its row and as wide, so the task it's about stays in sight (VlLMJCWB).
        assertEquals("10 under its row", with(rule.density) { 10.dp.toPx() }, tip.top - field.bottom, 1f)
        assertEquals("as wide as its row", listOf(field.left, field.right), listOf(tip.left, tip.right))
        rule.onAllNodes(hasTestTag("tip-ok") and inSight)[0].performClick()
        await { count("tip") == 0 }
        assertEquals("learned:explain-subtask", events().last())
        Tips.explain(Tips.EXPLAIN_SUBTASK, "t2")
        assertEquals("never asked again", "learned:explain-subtask", events().last())
    }

    // @feature:onboarding.tips
    @Test
    fun aTouchElsewherePutsTheExplanationAwayAndASheetCoversIt() {
        var covered by mutableStateOf(true)
        card(covered = { covered })
        rule.runOnIdle { Tips.answer(emptyList(), allowed = false, explain = Tips.EXPLAIN_SUBTASK) }
        rule.waitForIdle()
        assertEquals("under the sheet", 0, count("tip"))
        rule.runOnIdle { covered = false }
        await { count("tip") == 1 }
        rule.onNodeWithTag("elsewhere").performClick()
        await { count("tip") == 0 }
        assertEquals(listOf("start", "hidden:explain-subtask"), events())
    }

    // @feature:onboarding.tips
    @Test
    fun anExplanationWhoseFieldNeverComesGoes() {
        card(there = { false })
        rule.runOnIdle { Tips.answer(emptyList(), allowed = false, explain = Tips.EXPLAIN_SUBTASK) }
        rule.waitForIdle()
        assertEquals("nothing to point at", 0, count("tip"))
        await { rule.mainClock.advanceTimeBy(500); Tips.current == null }
    }

    // @feature:onboarding.tips
    @Test
    fun aTouchOnTheExplanationsTextStaysOnIt() {
        var under = 0
        card(under = { under++ })
        rule.runOnIdle { Tips.answer(emptyList(), allowed = false, explain = Tips.EXPLAIN_SUBTASK) }
        await { count("tip") == 1 }
        rule.onNodeWithTag("tip-text", useUnmergedTree = true).performTouchInput { click() }
        rule.waitForIdle()
        assertEquals("the card under it isn't touched", 0, under)
        assertEquals(1, count("tip"))
    }

    // @feature:onboarding.tips
    @Test
    fun aFieldOutOfSightForAMomentKeepsItsExplanation() {
        var there by mutableStateOf(true)
        card(there = { there })
        rule.runOnIdle { Tips.answer(emptyList(), allowed = false, explain = Tips.EXPLAIN_SUBTASK) }
        await { count("tip") == 1 }
        rule.mainClock.autoAdvance = false
        rule.runOnUiThread { there = false }
        rule.mainClock.advanceTimeBy(200)
        rule.runOnUiThread { there = true }
        rule.mainClock.advanceTimeBy(2_000)
        assertEquals("the card scrolled as the keyboard came", Tips.EXPLAIN_SUBTASK, Tips.current?.id)
        rule.runOnUiThread { there = false }
        rule.mainClock.advanceTimeBy(2_000)
        rule.mainClock.autoAdvance = true
        await { rule.mainClock.advanceTimeBy(100); Tips.current == null }
        assertEquals("hidden:explain-subtask", events().last())
    }

    // @feature:onboarding.tips
    @Test
    @Config(qualifiers = "w640dp-h180dp-land", fontScale = 1.5f)
    fun onALowScreenTheExplanationScrollsToItsButtons() {
        card()
        rule.runOnIdle { Tips.answer(emptyList(), allowed = false, explain = Tips.EXPLAIN_SUBTASK) }
        await { count("tip") == 1 }
        val tip = rule.onNodeWithTag("tip").fetchSemanticsNode().boundsInRoot
        val all = rule.onRoot().fetchSemanticsNode().boundsInRoot
        assertTrue("inside the screen: $tip $all", tip.top >= all.top && tip.bottom <= all.bottom)
        rule.onNodeWithTag("tip-ok").performScrollTo().performClick()
        await { count("tip") == 0 }
        assertEquals("learned:explain-subtask", events().last())
    }

    // @feature:onboarding.tips
    @Test
    fun backInTheAppTheCoreSaysAgainWhetherOneMayShow() {
        val owner = object : LifecycleOwner {
            override val lifecycle = LifecycleRegistry(this)
        }
        rule.runOnUiThread { owner.lifecycle.currentState = Lifecycle.State.RESUMED }
        rule.setContent {
            CompositionLocalProvider(LocalLifecycleOwner provides owner) {
                EnsydoTheme { TipHost(busy = false, inSettings = false, onLeave = {}, onAll = {}) }
            }
        }
        rule.waitForIdle()
        assertEquals("nothing more at the start", listOf("start"), events())
        fun leaveAndComeBack() = rule.runOnUiThread {
            owner.lifecycle.currentState = Lifecycle.State.CREATED
            owner.lifecycle.currentState = Lifecycle.State.RESUMED
        }
        leaveAndComeBack()
        assertEquals(listOf("start", "settings"), events())
        rule.runOnIdle { Tips.answer(emptyList(), allowed = true) }
        leaveAndComeBack()
        assertEquals("one may show already", listOf("start", "settings"), events())
    }

    private fun bubble(name: String) {
        Tips.answer(listOf("add-drag"), allowed = true)
        Tips.show("add-drag")
        rule.setContent {
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    Box(
                        Modifier.align(Alignment.BottomEnd).padding(24.dp).size(56.dp).tipAnchor(Tips.PLUS).background(LocalColors.current.foreground, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) { Ico(LucidePaths.Plus, LocalColors.current.background) }
                    TipHost(busy = false, inSettings = false, onLeave = {}, onAll = {})
                }
            }
        }
        await { count("tip") == 1 }
        rule.onRoot().captureRoboImage("screenshots/$name.png")
    }

    // @feature:onboarding.tips
    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun tipScreenshot() = bubble("tip-add-drag")

    // @feature:onboarding.tips
    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun tipScreenshotDark() = bubble("tip-add-drag-dark")

    /** What explains goes under its row, above only without room there, and with room on neither side where there's more; a button's tip goes above first. */
    // @feature:onboarding.tips
    @Test
    fun anExplanationTriesBelowFirst() {
        val window = Rect(0f, 0f, 400f, 400f)
        fun at(top: Float, h: Float, belowFirst: Boolean) = place(Rect(20f, top, 380f, top + 40f), 360f, h, window, 12f, 10f, belowFirst)
        assertEquals(Placed(20f, 210f, 180f, true), at(160f, 100f, belowFirst = true))
        assertEquals(Placed(20f, 50f, 180f, false), at(160f, 100f, belowFirst = false))
        assertEquals("no room below", Placed(20f, 190f, 180f, false), at(300f, 100f, belowFirst = true))
        assertTrue("on neither side: more below", at(100f, 300f, belowFirst = true).below)
        assertFalse("on neither side: more above", at(250f, 300f, belowFirst = true).below)
    }
}
