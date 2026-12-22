package com.ensydo.nativeapp.ui

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.BrowsePlace
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.core.SyncLimit
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The first sync's notice and the sync limit's banner: what they show and what their taps hand on. */
class SyncNoticesComposeTest : NotesComposeTest() {
    private val first = UiState(phase = Phase.Ready, firstSyncPulled = 3, syncStatus = "syncing")

    // @feature:sync.first-sync
    @Test
    fun theFirstSyncFillsTheTaskPagesUntilItIsThrough() {
        assertEquals(FirstSyncView(3, still = false, sync = SyncShown.Syncing), FirstSyncView.of(Route.Today, first))
        assertEquals(FirstSyncView(3, still = false, sync = SyncShown.Syncing), FirstSyncView.of(Route.List("l1"), first))
        // Not Settings or Routines, which aren't the task views.
        assertNull(FirstSyncView.of(Route.Settings, first))
        assertNull(FirstSyncView.of(Route.Routines, first))
        // Through: the page's own rows.
        assertNull(FirstSyncView.of(Route.Today, first.copy(firstSyncPulled = null)))
        // Offline: it says so.
        assertEquals(SyncShown.Offline, FirstSyncView.of(Route.Today, first.copy(syncStatus = "error", syncError = "offline"))?.sync)
        // The lists are here already: it's still coming.
        val browse = BrowseModel(inbox = null, areas = listOf(BrowseArea(null, null, false, listOf(BrowsePlace("l1", "Work", 0, 0)))), headings = false)
        assertTrue(FirstSyncView.of(Route.Today, first.copy(browse = browse))!!.still)
    }

    // @feature:sync.first-sync
    @Test
    fun offlineItOffersTryAgain() {
        var tried = 0
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalMotion provides Motion(reduced = true)) {
                    FirstSync(FirstSyncView(0, still = false, sync = SyncShown.Offline), { tried++ })
                }
            }
        }
        rule.onNodeWithTag("first-sync-retry").performClick()
        assertEquals(1, tried)
    }

    // @feature:sync.first-sync
    @Test
    fun whileItRunsItCountsWhatCame() {
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalMotion provides Motion(reduced = true)) {
                    FirstSync(FirstSyncView(1, still = false, sync = SyncShown.Syncing), {})
                }
            }
        }
        rule.onNodeWithTag("first-sync-spinner").assertIsDisplayed()
        rule.onNodeWithTag("first-sync-count").assertIsDisplayed()
        assertEquals(0, rule.onAllNodes(androidx.compose.ui.test.hasTestTag("first-sync-retry")).fetchSemanticsNodes().size)
    }

    /** A task page with one row, under the first sync [of] gives for it. */
    private fun inbox(state: UiState) = rule.setContent {
        EnsydoTheme {
            CompositionLocalProvider(LocalMotion provides Motion(reduced = true), LocalFirstSync provides FirstSyncView.of(Route.Inbox, state)) {
                Page(PageHead("Inbox", LucidePaths.List, LocalColors.current.foreground), Chrome(), LazyListState()) {
                    item { Text("Water the plants", Modifier.testTag("row")) }
                }
            }
        }
    }

    // A profile on this device only never syncs, so nothing is pulled ever: its page shows its rows,
    // never a first sync (the web's `!local`), even if a first sync were told.
    // @feature:sync.first-sync
    @Test
    fun aDeviceOnlyProfilesTaskPageShowsItsRows() {
        val local = UiState(phase = Phase.Ready, session = Session.local(), firstSyncPulled = 0, syncStatus = "idle")
        assertNull(FirstSyncView.of(Route.Inbox, local))
        inbox(local)
        rule.onNodeWithTag("row").assertIsDisplayed()
        rule.onNodeWithTag("first-sync").assertDoesNotExist()
    }

    // An account on a new device that's offline at its first start: the first sync stands in for the
    // page with Try again (no spinner that can't end), as the web's (e2e/first-sync.spec.ts).
    // @feature:sync.first-sync
    @Test
    fun anAccountOfflineAtItsFirstStartSaysSoWithTryAgain() {
        val offline = UiState(phase = Phase.Ready, session = Session("https://example.org", "a@b.c", "u1", "t"), firstSyncPulled = 0, syncStatus = "error", syncError = "offline")
        inbox(offline)
        rule.onNodeWithTag("first-sync-retry").assertIsDisplayed()
        rule.onNodeWithTag("first-sync-spinner").assertDoesNotExist()
        rule.onNodeWithTag("row").assertDoesNotExist()
    }

    // @feature:sync.limits
    @Test
    fun theBannerClosesWithItsX() {
        var closed = 0
        rule.setContent { EnsydoTheme { SyncBanner(SyncNoticeView(SyncLimit.Storage) { closed++ }) } }
        assertEquals(0, rule.onAllNodes(androidx.compose.ui.test.hasTestTag("banner-action")).fetchSemanticsNodes().size)
        rule.onNodeWithTag("banner-close").performClick()
        assertEquals(1, closed)
    }

    // @feature:sync.update-required
    @Test
    fun tooOldForTheServerTheBannerOffersUpdate() {
        rule.setContent { EnsydoTheme { SyncBanner(SyncNoticeView(SyncLimit.Update) {}) } }
        rule.onNodeWithTag("banner-action").assertIsDisplayed()
    }
}
