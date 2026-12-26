package com.ensydo.nativeapp.guide

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.onboarding.ListEmpty
import com.ensydo.nativeapp.tips.tipTouches
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

/** The guide's bubble on a small stand-in for the app: what each step points at, and what its buttons and touches tell the core. */
class GuideComposeTest : NotesComposeTest() {
    private val sent = mutableListOf<JSONObject>()
    private fun steps() = sent.map { e -> e.optJSONObject("step")?.getString("type") ?: e.getString("event") }
    private var facts by mutableStateOf(GuideFacts())
    private var task = """{"id":"t1","listId":"l1","dated":false,"repeats":false}"""

    private val screens = object : ScreenSource {
        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String = """{"screen":"guide","begin":false,"over":false,"task":$task}"""

        override fun send(event: () -> JSONObject) {}
    }

    @Before
    fun attach() {
        Guide.clear()
        Guide.attach { build -> sent += build(); true }
    }

    @After
    fun detach() {
        Guide.clear()
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
    }

    private fun on(beat: Beat) = rule.runOnIdle { Guide.answer(JSONObject().put("beat", beat.id).apply { if (beat != Beat.Add) put("taskId", "t1") }) }

    private fun app(example: ((String) -> Unit)? = null) = rule.setContent {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().tipTouches()) {
                if (example != null) ListEmpty(inbox = true, onExample = example)
                Box(Modifier.align(Alignment.CenterStart).padding(start = 16.dp).size(200.dp, 48.dp).guideAnchor(Guide.ROW, "t1").testTag("row")) {
                    Box(Modifier.size(48.dp).guideAnchor(Guide.CHECK, "t1"))
                }
                Box(Modifier.align(Alignment.TopEnd).padding(8.dp).size(48.dp).guideAnchor(Guide.WHEN).testTag("when"))
                Box(Modifier.align(Alignment.BottomEnd).padding(16.dp).size(56.dp).guideAnchor(Guide.PLUS).testTag("plus"))
                GuideDim()
                GuideHost(screens, ready = true, facts, barTop = 90.dp, kindOf = { GuideDraft.Typed.Undated }, onShow = {}, onCloseBrowse = {})
            }
        }
    }

    private fun bubble(text: String) {
        await { rule.mainClock.advanceTimeBy(100); count("guide") == 1 }
        rule.onNodeWithTag("guide-text", useUnmergedTree = true).assertTextEquals(text)
    }

    // @feature:onboarding.guide
    @Test
    fun itPointsAtThePlusAndTheFirstTouchEndsTheDimming() {
        app()
        on(Beat.Add)
        bubble("Welcome! What's on your mind? Write it down here.")
        assertEquals(1, count("guide-dim"))
        rule.onNodeWithTag("row").performTouchInput { click() }
        await { count("guide-dim") == 0 }
        assertEquals("the bubble stays", 1, count("guide"))
        rule.onAllNodes(hasTestTag("guide-skip") and inSight)[0].performClick()
        assertEquals("skip", steps().last())
    }

    // @feature:onboarding.guide
    @Test
    fun theDateButtonsBubbleGoesOnWithGotItOrWithATapOnTheButton() {
        facts = GuideFacts(card = "t1")
        app()
        on(Beat.When)
        bubble("Set a date here, and a time, repeat or reminder if you like.")
        rule.onAllNodes(hasTestTag("guide-ok") and inSight)[0].performClick()
        assertEquals("ok", steps().last())
        val before = steps().count { it == "ok" }
        rule.onNodeWithTag("when").performTouchInput { click() }
        rule.waitForIdle()
        assertEquals(before + 1, steps().count { it == "ok" })
        await { count("guide") == 0 }
    }

    // @feature:onboarding.guide
    @Test
    fun aTaskNotDoneYetIsLeftWithNotYetAndThenItIsOver() {
        app()
        on(Beat.Finish)
        bubble("Done? Tick the circle.")
        rule.onNodeWithTag("guide-progress", useUnmergedTree = true).assertTextEquals("5 of 7")
        rule.onAllNodes(hasTestTag("guide-ok") and inSight)[0].performClick()
        assertEquals("ok", steps().last())
        rule.runOnIdle { Guide.answer(null) }
        await { count("guide") == 0 }
    }

    // As from the "Add to Inbox" shortcut, with the first task still to be opened.
    // @feature:onboarding.guide
    @Test
    fun aNewTasksCardIsntCoveredByTheBubbleOfALaterStep() {
        var adding by mutableStateOf(false)
        rule.setContent {
            EnsydoTheme {
                Box(Modifier.fillMaxSize()) {
                    Box(Modifier.align(Alignment.CenterStart).padding(start = 16.dp).size(200.dp, 48.dp).guideAnchor(Guide.ROW, "t1"))
                    if (adding) GuideDrafting({ "Milk" }) {}
                    GuideDim()
                    GuideHost(screens, ready = true, facts, barTop = 90.dp, kindOf = { GuideDraft.Typed.Undated }, onShow = {}, onCloseBrowse = {})
                }
            }
        }
        on(Beat.Open)
        bubble("Tap your task to open it.")
        rule.runOnIdle { adding = true }
        await { count("guide") == 0 && count("guide-dim") == 0 }
        rule.runOnIdle { adding = false }
        bubble("Tap your task to open it.")
    }

    // @feature:onboarding.guide
    @Test
    fun theEmptyInboxOffersExamplesBesideTheBubble() {
        val picked = mutableListOf<String>()
        app { picked += it }
        assertEquals("not without the guide", 1, count("empty-list"))
        on(Beat.Add)
        await { count("empty-guide") == 1 }
        // The + has its bubble all the same (the web's), and with it Skip.
        await { rule.mainClock.advanceTimeBy(100); count("guide") == 1 }
        rule.onNodeWithTag("guide-example-0").performClick()
        assertEquals(listOf("Call Anna tomorrow 5pm"), picked)
    }

    // A rotation takes the activity with the open card: the guide stays at its date button.
    // @feature:onboarding.guide
    @Test
    fun turningThePhoneIsntClosingTheCard() {
        val card = mutableStateOf<String?>("t1")
        rule.setContent { com.ensydo.nativeapp.guide.GuideCard(card.value) }
        on(Beat.When)
        rule.runOnIdle { sent.clear() }
        rule.runOnIdle { card.value = null }
        rule.waitForIdle()
        assertEquals(listOf("closed"), steps())
        rule.runOnIdle { card.value = "t1" }
        rule.waitForIdle()
        rule.runOnIdle { sent.clear() }
        ((rule as AndroidComposeTestRule<*, *>).activityRule as ActivityScenarioRule<*>).scenario.recreate()
        assertEquals(emptyList<String>(), steps().filter { it == "closed" })
    }
}
