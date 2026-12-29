package com.ensydo.nativeapp.screens.list

import android.app.Application
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.hasText
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.BrowsePlace
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.bar.BarSlotsStore
import com.ensydo.nativeapp.screens.bar.BarViewModel
import com.ensydo.nativeapp.screens.settings.SettingsViewModel
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalWritten
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.Inbox
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** A list on the back stack, over or under another one (tT2Znrcs). */
class ListRouteTest : NotesComposeTest() {
    private class Gone(private val model: String = MISSING) : ScreenSource {
        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String? = model

        override fun send(event: () -> JSONObject) = Unit
    }

    private fun shown(text: String) = rule.onAllNodes(hasText(text), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    /** Under the back gesture the list before is drawn while the other one is still the open one. */
    // @feature:views.url-links
    @Test
    fun aListUnderAnotherShowsItsOwnTitle() {
        val app: Application = ApplicationProvider.getApplicationContext()
        val vm = AppViewModel(app)
        val browse = BrowseModel(
            inbox = BrowsePlace("in", "Inbox", 0, 0),
            areas = listOf(BrowseArea("home", "Home", false, listOf(BrowsePlace("garden", "Garden", 0, 0), BrowsePlace("shed", "Shed", 0, 0)))),
            headings = true,
        )
        val state = mutableStateOf(UiState(phase = Phase.Ready, spaceId = "shed", inboxId = "in", browse = browse))
        rule.setContent {
            EnsydoTheme {
                RouteScope(
                    Route.List("garden"), vm, SettingsViewModel(vm.screens), BarViewModel(vm.screens, BarSlotsStore.Memory()), state, Chrome(),
                    onOpenTask = {}, onSignIn = {}, onFeedback = {}, below = true,
                ).apply { listRoutes() }.Screen()
            }
        }
        rule.waitForIdle()
        assertEquals(listOf(true, false), listOf(shown("Garden"), shown("Shed")))
    }

    private var left = 0
    private var below by mutableStateOf(false)

    /** The page asked for what was just written: from here a list the core lacks has its moment to come. */
    private var waiting = false

    private fun show(core: ScreenSource) {
        val vm = ListViewModel(core, "garden", PrefsListStore(ApplicationProvider.getApplicationContext()))
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalWritten provides { waiting = true }) {
                    ListPageScreen(
                        vm, Chrome(), PageHead("Garden", LucidePaths.Inbox, Color.Black), Route.List("garden").tag, rememberLazyListState(),
                        onOpenTask = {}, onCheck = { _, _ -> }, below = below, notesCore = FakeNotesCore(), onMissing = { left++ },
                    )
                }
            }
        }
        await { vm.state.value != ScreenState.Loading }
    }

    /** Deleted on another device, a list is in the trash: the core still has it, its page leaves once it's on top. */
    // @feature:lists.delete
    @Test
    fun aListInTheTrashIsLeftOnceItIsOnTop() {
        below = true
        show(Gone(TRASHED))
        rule.waitForIdle()
        assertEquals(0, left)
        rule.runOnIdle { below = false }
        await { left == 1 }
    }

    /** A list the core doesn't have: left too, but a new one gets a moment to come. */
    // @feature:lists.delete
    @Test
    fun aListTheCoreLacksIsLeftAfterAMoment() {
        rule.mainClock.autoAdvance = false
        show(Gone())
        // The model comes from another thread: the page may see it only some frames after [show] did.
        await { waiting || false.also { rule.mainClock.advanceTimeByFrame() } }
        rule.mainClock.advanceTimeBy(700)
        assertEquals(0, left)
        rule.mainClock.advanceTimeBy(600)
        assertEquals(1, left)
    }

    private companion object {
        const val MISSING = """{"screen":"missing"}"""
        const val TRASHED = """{"screen":"list","id":"garden","name":"Garden","description":"","inbox":false,"archived":false,"trashed":true,""" +
            """"options":{"group":"section","sort":"manual","dir":"asc","doneMode":"off","groupings":["section"],"sortings":["manual"]},""" +
            """"sections":[],"rows":[],"groups":[],"done":[],"doneSubtasks":0,"progress":0,"parts":[]}"""
    }
}
