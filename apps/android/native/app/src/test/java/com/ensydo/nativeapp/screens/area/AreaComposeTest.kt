package com.ensydo.nativeapp.screens.area

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.BrowsePlace
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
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

/** An area opens from its heading in Browse; its page shows each list's heading over its open tasks, and a heading opens its list. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class AreaComposeTest : NotesComposeTest() {
    /** The core's area screen for Home, read by windows, as the core publishes it. */
    private class Fake(val missing: Boolean = false) : ScreenSource {
        val sent = CopyOnWriteArrayList<JSONObject>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String? =
            if (missing) """{"screen":"missing"}""" else if (JSONObject(key).optString("screen") == "area") areaWindow(0, listOf("c1", "c2", "c3", "g0")) else null

        override fun send(event: () -> JSONObject) {
            sent.add(event())
        }
    }

    private var core = Fake()
    private var left = false
    private val ui = Chrome()
    private val opened = mutableListOf<String>()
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
                AreaScreen(remember(id) { AreaViewModel(core, id) }, ui, onOpenList = { opened += it }, onOpenTask = {}, onCheck = { _, _ -> }, onMissing = { left = true })
            }
        }
    }

    // @feature:areas.page
    @Test
    fun anAreasHeadingInBrowseOpensItsPageWithEachListsOpenTasks() {
        app()
        // "Shared with you" has no page: only Home's heading opens one.
        assertEquals(0, count("area:null"))
        rule.onNodeWithTag("area:home").performClick()
        await { count("area-list-garden") > 0 }
        assertEquals("home", area)
        // The page asked the core for a window of its items before it showed.
        assertTrue(core.sent.any { it.optString("event") == "window" && it.getJSONObject("key").optString("id") == "home" })
        for (tag in listOf("area-list-chores", "task-c1", "task-c2", "task-c3", "area-list-garden", "task-g0")) {
            rule.onNodeWithTag(tag).assertIsDisplayed()
        }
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
        await { left }
    }
}
