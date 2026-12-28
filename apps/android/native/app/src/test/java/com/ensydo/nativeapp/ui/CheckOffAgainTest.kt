package com.ensydo.nativeapp.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.TaskRow as Task
import com.ensydo.nativeapp.ui.TaskRow as TaskRowView
import kotlinx.coroutines.MainScope
import org.junit.Assert.assertEquals
import org.junit.Test

/** The box of a row after it's ticked off (1SXsBHPp). */
class CheckOffAgainTest : NotesComposeTest() {
    private var task by mutableStateOf(Task("t1", "Water the plants", done = false, listId = "inbox", start = DateFact("2026-12-16", null, 0), repeats = true))
    private val checks = mutableListOf<Boolean>()

    private val ui = Chrome()
    private var onPage by mutableStateOf(true)

    /** The app on screen or off it, as the row sees it. */
    private val owner = object : LifecycleOwner {
        override val lifecycle = LifecycleRegistry.createUnsafe(this).apply { currentState = Lifecycle.State.RESUMED }
    }

    private fun show() = rule.setContent {
        CompositionLocalProvider(LocalLifecycleOwner provides owner) {
            EnsydoTheme { if (onPage) TaskRowView(task = task, ui = ui, onOpen = {}, onCheck = { _, on -> checks += on }) }
        }
    }

    /** Ticks it, and stops in the middle of the animation. */
    private fun halfTicked() {
        rule.mainClock.autoAdvance = false
        box().performClick()
        rule.mainClock.advanceTimeBy(60)
        assertEquals(emptyList<Boolean>(), checks)
    }

    private fun box() = rule.onNodeWithTag("check-t1")

    private fun tick(times: Int) {
        rule.mainClock.autoAdvance = false
        box().performClick()
        await {
            rule.mainClock.advanceTimeByFrame()
            checks.size == times
        }
        box().assertIsOn()
    }

    /** A repeating task moves on to its next date and is never done: its box is empty there, and works. */
    // @feature:tasks.complete
    @Test
    fun aRepeatingTaskCanBeTickedOffAgainOnItsNextDate() {
        show()
        tick(1)
        rule.runOnUiThread { task = task.copy(start = DateFact("2026-12-17", null, 1)) }
        rule.mainClock.advanceTimeBy(100)
        box().assertIsOff()
        tick(2)
        assertEquals(listOf(true, true), checks)
    }

    // @feature:tasks.complete
    @Test
    fun aTaskWhoseCheckOffCameToNothingIsOpenAgain() {
        show()
        tick(1)
        rule.mainClock.advanceTimeBy(5_000)
        box().assertIsOn()
        rule.mainClock.advanceTimeBy(6_000)
        box().assertIsOff()
    }

    // @feature:tasks.complete
    @Test
    fun undoneItIsOpenAgain() {
        show()
        tick(1)
        val open = task
        rule.runOnUiThread { task = open.copy(done = true) }
        rule.mainClock.advanceTimeBy(100)
        box().assertIsOn()
        rule.runOnUiThread { task = open }
        repeat(10) {
            rule.mainClock.advanceTimeByFrame()
            org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        }
        box().assertIsOff()
    }

    /** Animations stand still in the background, where Android ends the app: the tick was lost (8nq2R9Xq). */
    // @feature:tasks.complete
    @Test
    fun leavingTheAppRightAfterATickKeepsIt() {
        show()
        halfTicked()
        rule.runOnUiThread { owner.lifecycle.currentState = Lifecycle.State.CREATED }
        assertEquals(listOf(true), checks)
        rule.runOnUiThread { owner.lifecycle.currentState = Lifecycle.State.RESUMED }
        rule.mainClock.advanceTimeBy(2_000)
        assertEquals(listOf(true), checks)
    }

    // @feature:tasks.complete
    @Test
    fun goingToAnotherPageRightAfterATickKeepsIt() {
        show()
        halfTicked()
        rule.runOnUiThread { onPage = false }
        await {
            rule.mainClock.advanceTimeByFrame()
            checks.isNotEmpty()
        }
        assertEquals(listOf(true), checks)
    }

    /** Ticked in its card: the row does it, or, when it isn't on the page, nobody did (8nq2R9Xq). */
    // @feature:tasks.complete
    @Test
    fun aTickFromTheCardNeedsNoRowOnThePage() {
        show()
        val done = mutableListOf<String>()
        fun tickInCard(id: String) = rule.runOnUiThread { ui.checkOffInRow(id, MainScope(), owner.lifecycle, 0) { done += it } }
        tickInCard("elsewhere")
        await { done.isNotEmpty() }
        tickInCard("t1")
        await { checks.isNotEmpty() }
        assertEquals(listOf("elsewhere"), done)
        rule.runOnUiThread { owner.lifecycle.currentState = Lifecycle.State.CREATED }
        tickInCard("t1")
        assertEquals(listOf("elsewhere", "t1"), done)
    }
}
