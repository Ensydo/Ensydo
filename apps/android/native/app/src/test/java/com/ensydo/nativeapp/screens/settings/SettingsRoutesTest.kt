package com.ensydo.nativeapp.screens.settings

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.screens.bar.BarSlotsStore
import com.ensydo.nativeapp.screens.bar.BarViewModel
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test

/** Settings' routes give their pages Settings' search (nlwTtpgs). */
class SettingsRoutesTest : NotesComposeTest() {
    private val vm = AppViewModel(ApplicationProvider.getApplicationContext<Application>())
    private val state = mutableStateOf(UiState(phase = Phase.Ready))
    private val synced = SettingsViewModel(vm.screens)

    private fun at(route: Route) =
        RouteScope(route, vm, synced, BarViewModel(vm.screens, BarSlotsStore.Memory()), state, Chrome(), onOpenTask = {}, onSignIn = {}, onFeedback = {})

    // @feature:settings.sections-nav
    @Test
    fun theHeadersButtonSearchesSettingsOnEveryPage() {
        var route by mutableStateOf<Route>(Route.Settings)
        rule.setContent { EnsydoTheme { key(route) { at(route).apply { settingsRoutes() }.Screen() } } }
        for (r in listOf(Route.Settings, Route.SettingsPage("appearance"), Route.Calendars, Route.Groups, Route.Group("g"))) {
            route = r
            await { count("page-search") == 1 }
            rule.onNodeWithTag("page-search").assertContentDescriptionEquals("Search settings")
        }
    }

    /** What's found takes the page's place: back goes to Settings, not through the pages searched from. */
    // @feature:settings.sections-nav
    @Test
    fun whatIsFoundTakesThePagesPlace() {
        lateinit var search: SettingsSearch
        vm.nav.start(Route.Inbox)
        listOf(Route.Settings, Route.SettingsPage("appearance")).forEach(vm.nav::go)
        rule.setContent { InSettings(at(Route.SettingsPage("appearance"))) { search = checkNotNull(LocalSettingsSearch.current) } }
        fun open(id: String, setting: String?, vararg over: Route) {
            rule.runOnIdle { search.onOpen(id, setting) }
            assertEquals(listOf(Route.Inbox, Route.Settings, *over), vm.nav.stack.value)
        }
        open("notifications", "reminders", Route.SettingsPage("notifications", "reminders"))
        open("calendars", null, Route.Calendars)
        open("groups", null, Route.Groups)
        // From a group's page to the groups: there once.
        vm.nav.go(Route.Group("g"))
        open("groups", null, Route.Groups)
    }

    /** Something else in the app changed (a sync): the pages keep the search they have, and aren't drawn again for it. */
    @Test
    fun theSearchStaysTheSameWhenTheAppsStateChanges() {
        val given = mutableListOf<SettingsSearch?>()
        rule.setContent {
            state.value
            InSettings(at(Route.Calendars)) { given += LocalSettingsSearch.current }
        }
        rule.runOnIdle { state.value = state.value.copy(spaceId = "other") }
        rule.waitForIdle()
        assertSame(given.first(), given.last())
    }
}
