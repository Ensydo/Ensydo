package com.ensydo.nativeapp.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.BrowsePlace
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
