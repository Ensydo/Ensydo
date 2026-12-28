package com.ensydo.nativeapp.screens.area

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.BrowsePlace
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.PhoneTouch
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.list.DropSlot
import com.ensydo.nativeapp.ui.LocalListDrop
import com.ensydo.nativeapp.ui.LocalRowSelection
import com.ensydo.nativeapp.ui.RowSelection
import com.ensydo.nativeapp.ui.BarCardState
import com.ensydo.nativeapp.ui.BrowseCard
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.Place
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import java.util.concurrent.CopyOnWriteArrayList

/**
 * An area opens from its heading in Browse; its page shows its own open tasks, then each list's
 * heading over its open tasks, and a heading opens its list. Its own tasks drag as a list's do;
 * its lists' don't, and say why.
 */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class AreaComposeTest : NotesComposeTest() {
    /** The core's list screen of area Home (its own task, then its lists), as the core publishes it. */
    private class Fake(val missing: Boolean = false, val description: String? = null) : ScreenSource {
        val sent = CopyOnWriteArrayList<JSONObject>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String? =
            if (missing) """{"screen":"missing"}""" else if (JSONObject(key).optString("screen") == "list") areaList(description = description) else null

        override fun send(event: () -> JSONObject) {
            sent.add(event())
        }
    }

    private var core = Fake()
    private var left = false
    private val ui = Chrome()
    private val opened = mutableListOf<String>()
    private val drops = mutableListOf<Pair<String, DropSlot>>()
    private val off = mutableListOf<String>()
    private val described = mutableListOf<String>()
    private var area by mutableStateOf<String?>(null)

    private val browse = BrowseModel(
        inbox = null,
        areas = listOf(
            BrowseArea("home", "Home", false, listOf(BrowsePlace("chores", "Chores", 0, 0), BrowsePlace("garden", "Garden", 0, 0))),
            BrowseArea(null, null, true, listOf(BrowsePlace("shared", "Shared list", 0, 0))),
        ),
        headings = true,
    )

    /** Browse, until an area's heading opens its page. */
    private fun app() = rule.setContent {
        EnsydoTheme {
            val scope = rememberCoroutineScope()
            val cards = remember { BarCardState(scope).apply { browseH = 3000f } }
            val id = area
            if (id == null) {
                BrowseCard(UiState(browse = browse), ui, cards, Place.Inbox, onOpenInbox = {}, onOpenList = { opened += it }, onOpenArea = { area = it })
            } else {
                val (list, board) = remember(id) { areaModels(core, id) }
                PhoneTouch {
                    // As in the app, a hold selects (a row that can't be dragged is still held).
                    CompositionLocalProvider(LocalListDrop provides ui.listDrop, LocalRowSelection provides RowSelection(hold = {})) {
                        AreaScreen(
                            list, board, ui, rememberLazyListState(), onOpenList = { opened += it }, onOpenTask = {}, onCheck = { _, _ -> },
                            onMissing = { left = true }, onDescribe = { md, _ -> described += md }, notesCore = FakeNotesCore(),
                            onDrop = { t, slot -> drops += t to slot },
                        )
                    }
                }
            }
        }
    }

    // @feature:areas.page
    @Test
    fun anAreasHeadingInBrowseOpensItsPageWithItsOwnTasksThenEachListsOpenTasks() {
        app()
        // "Shared with you" has no page: only Home's heading opens one.
        assertEquals(0, count("area:null"))
        rule.onNodeWithTag("area:home").performClick()
        await { count("area-list-garden") > 0 }
        assertEquals("home", area)
        val tags = listOf("task-o1", "area-list-chores", "task-c1", "task-c2", "task-c3", "area-list-garden", "task-g0")
        for (tag in tags) rule.onNode(hasTestTag(tag) and inSight).assertIsDisplayed()
        // Its own tasks first, then the lists in the core's order.
        val tops = tags.map { rule.onNode(hasTestTag(it) and inSight).getUnclippedBoundsInRoot().top }
        assertEquals(tops.sorted(), tops)
    }

    /** Its own task held and moved drops among its own tasks (the core's `drop` on the area). */
    // @feature:areas.page
    @Test
    fun itsOwnTaskDrags() {
        app()
        rule.onNodeWithTag("area:home").performClick()
        await { count("task-o1") > 0 }
        rule.onNodeWithTag("task-o1").performTouchInput {
            down(Offset(300f, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, 30f))
            moveBy(Offset(0f, 30f))
            up()
        }
        rule.waitForIdle()
        assertEquals("o1", drops.single().first)
        assertEquals("none", drops.single().second.part)
        assertTrue(off.isEmpty())
    }

    /** A list's task held and moved doesn't drag: the page says whose it is (the web's `drag_reason_sublist`). */
    // @feature:areas.page
    @Test
    fun aListsTaskDoesntDragAndSaysWhy() {
        ui.dragOff = { off += it }
        app()
        rule.onNodeWithTag("area:home").performClick()
        await { count("task-c1") > 0 }
        rule.onNodeWithTag("task-c1").performTouchInput {
            down(Offset(300f, 20f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50)
            moveBy(Offset(0f, 30f))
            moveBy(Offset(0f, 30f))
            up()
        }
        rule.waitForIdle()
        assertTrue(drops.isEmpty())
        assertEquals(listOf("Chores"), off)
    }

    // @feature:areas.page
    @Test
    fun aListsHeadingOpensTheList() {
        app()
        rule.onNodeWithTag("area:home").performClick()
        await { count("area-list-garden") > 0 }
        rule.onNodeWithTag("area-list-garden").performClick()
        rule.waitForIdle()
        assertEquals(listOf("garden"), opened)
    }

    /** An area gone while open (deleted, or no longer shared) leaves its page rather than stay empty. */
    // @feature:areas.page
    @Test
    fun aMissingAreaLeavesItsPage() {
        core = Fake(missing = true)
        app()
        rule.onNodeWithTag("area:home").performClick()
        // Never there: it gets a moment to come first.
        await { rule.mainClock.advanceTimeBy(100); left }
    }

    /** Typing in an area's description writes it (the core's list description event), as on a list's page. */
    // @feature:areas.page
    // @feature:notes.list-description
    @Test
    fun typingInItsDescriptionWritesIt() {
        core = Fake(description = "Everything about the house")
        app()
        rule.onNodeWithTag("area:home").performClick()
        await { count("notes-row-0") > 0 }
        assertEquals(1, count("list-notes"))
        rule.onNodeWithTag("notes-row-0").performTextInput("!")
        await { rule.mainClock.advanceTimeBy(100); described.isNotEmpty() }
        assertEquals(listOf("md1"), described)
    }
}
