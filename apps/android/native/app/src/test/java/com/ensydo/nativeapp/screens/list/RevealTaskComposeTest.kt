package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.List
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A move's Show: the list it went to scrolls to the task and flashes it (the web's `revealTask`). */
class RevealTaskComposeTest : NotesComposeTest() {
    private lateinit var state: LazyListState
    private val ui = Chrome()
    private var folded by mutableStateOf(emptySet<String>())
    private var model by mutableStateOf(sampleList)
    private val last = sampleList.parts.last { it.head is PartHead.Section && it.rows.isNotEmpty() }
    private val task = last.rows.last().task.id
    private val key = last.key + "/" + task

    private val asked = mutableListOf<Pair<Int, Int>>()
    private var onAsked: (Int, Int) -> Unit = { _, _ -> }

    private var picked: (DoneKind) -> Unit = {}

    private fun page() = rule.setContent {
        EnsydoTheme {
          CompositionLocalProvider(LocalPickDoneKind provides { picked(it) }) {
            state = rememberLazyListState()
            ListContent(
                ScreenState.Ready(model),
                folded,
                ui,
                PageHead("Work", LucidePaths.List, LocalColors.current.foreground),
                "route-list",
                state,
                {}, { _, _ -> }, {}, {}, {}, { folded = if (it in folded) folded - it else folded + it }, {},
                onWindow = { from, to -> asked += from to to; onAsked(from, to) },
            )
          }
        }
    }

    private fun inSight() = state.layoutInfo.visibleItemsInfo.any { it.key == key }

    // @feature:tasks.undo
    @Test
    fun aTaskInAFoldedSectionIsUnfoldedScrolledToAndFlashed() {
        folded = setOf(foldKey(sampleList, last)!!)
        page()
        rule.waitForIdle()
        assertTrue("out of sight first", !inSight())
        ui.reveal = task
        rule.waitForIdle()
        assertEquals(emptySet<String>(), folded)
        assertTrue("in sight", inSight())
        assertEquals(task, ui.flash?.first)
        assertNull("once", ui.reveal)
    }

    // The core writes the move and the list's next model comes after the page opened.
    // @feature:tasks.undo
    @Test
    fun aTaskThatComesLaterIsWaitedFor() {
        model = sampleList.copy(parts = sampleList.parts.map { p -> if (p.key == last.key) p.copy(rows = p.rows.filter { it.task.id != task }) else p })
        ui.reveal = task
        rule.mainClock.autoAdvance = false
        page()
        rule.mainClock.advanceTimeBy(500)
        assertEquals("still asked for", task, ui.reveal)
        // (With the clock running again: paused, what the main thread has queued waits.)
        rule.mainClock.autoAdvance = true
        rule.runOnIdle { model = sampleList }
        rule.waitForIdle()
        assertTrue("in sight", inSight())
        assertNull(ui.reveal)
    }

    // @feature:tasks.undo
    @Test
    fun aTaskThatNeverComesIsLetGo() {
        ui.reveal = "nowhere"
        page()
        rule.mainClock.advanceTimeBy(4000)
        rule.waitForIdle()
        assertNull(ui.reveal)
        assertNull(ui.flash)
    }

    // Far down a long list, outside the window that's read: the list is read whole once.
    // @feature:tasks.undo
    @Test
    fun aTaskOutsideTheWindowIsLookedForInTheWholeList() {
        val unread = last.copy(rows = last.rows.map { if (it.task.id == task) it.copy(task = it.task.copy(id = "#1"), placeholder = true) else it })
        val parts = { p: ListPart -> sampleList.parts.map { if (it.key == last.key) p else it } }
        model = sampleList.copy(parts = parts(unread), count = 300)
        onAsked = { from, to -> if (from == 0 && to == 300) model = sampleList.copy(count = 300) }
        ui.reveal = task
        page()
        rule.waitForIdle()
        assertEquals("the whole list, once", 1, asked.count { it == 0 to 300 })
        assertTrue("in sight", inSight())
        assertEquals(task, ui.flash?.first)
        assertNull(ui.reveal)
    }

    // Completed shows only its won't-do tasks: a done one to show brings them all back.
    // @feature:tasks.wont-do
    @Test
    fun aTaskOfTheOtherKindOfCompletedShowsThemAll() {
        fun list(kind: DoneKind) = sampleDoneList.copy(
            count = 20,
            parts = sampleDoneList.parts.map { if (it.head == PartHead.Completed) it.copy(at = 17, rows = if (kind == DoneKind.All) it.rows else it.rows.drop(1), completed = DoneSplit(1, 2, kind)) else it },
        )
        val done = sampleDoneList.parts.last().rows.first().task.id
        model = list(DoneKind.WontDo)
        ui.reveal = done
        picked = { model = list(it) }
        page()
        rule.waitForIdle()
        assertEquals(done, ui.flash?.first)
        assertNull(ui.reveal)
    }
}
