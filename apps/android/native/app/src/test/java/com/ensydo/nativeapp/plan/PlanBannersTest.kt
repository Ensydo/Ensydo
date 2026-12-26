package com.ensydo.nativeapp.plan

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The plan's banners (the web's `plan-notices.ts` in its Play build): the core's order and texts,
 * a ✕ hands its key back (the core puts it off), the trial's offer's button opens the offer, and
 * with no banners (billing off) nothing is drawn.
 */
class PlanBannersTest : NotesComposeTest() {
    private var notices by mutableStateOf(
        listOf(
            PlanNotice("plan-sync", Said("notice_sync_offer"), Said("notice_sync_offer_detail", days = 14), true, "trial"),
            PlanNotice("plan-shared", Said("notice_shared_paused"), Said("notice_shared_paused_detail"), false, null),
        ),
    )
    private val closed = mutableListOf<String>()
    private var offers = 0

    private fun show() = rule.setContent {
        EnsydoTheme {
            CompositionLocalProvider(
                LocalPlanBanners provides notices.takeIf { it.isNotEmpty() }?.let { n ->
                    PlanBannersView(n, { key -> closed += key; notices = notices.filter { it.key != key } }, { offers++ })
                },
            ) {
                Box(Modifier.fillMaxSize()) { LocalPlanBanners.current?.let { PlanBanners(it) } }
            }
        }
    }

    private fun inBanner(key: String, tag: String) = hasTestTag(tag) and hasAnyAncestor(hasTestTag("plan-notice-$key"))

    // @feature:billing.plan-notices
    @Test
    fun showsTheCoresBannersWithTheirTexts() {
        show()
        rule.onNode(inBanner("plan-sync", "banner-title") and inSight).assertTextContains("Your free trial is waiting", substring = true)
        rule.onNode(hasTestTag("plan-notice-plan-shared") and inSight).assertExists()
        // A problem has no button; only the offer has one.
        rule.onNode(inBanner("plan-shared", "banner-action")).assertDoesNotExist()
    }

    // @feature:billing.plan-notices
    @Test
    fun aCloseHandsItsKeyBack() {
        show()
        rule.onNode(inBanner("plan-shared", "banner-close")).performClick()
        rule.waitForIdle()
        assertEquals(listOf("plan-shared"), closed)
        rule.onNodeWithTag("plan-notice-plan-shared").assertDoesNotExist()
        rule.onNode(hasTestTag("plan-notice-plan-sync") and inSight).assertExists()
    }

    // @feature:billing.trial
    @Test
    fun theOffersButtonOpensTheTrial() {
        show()
        rule.onNode(inBanner("plan-sync", "banner-action")).performClick()
        rule.waitForIdle()
        assertEquals(1, offers)
        assertEquals(emptyList<String>(), closed)
    }

    // @feature:billing.plan-notices
    @Test
    fun oneOfferAtATimeTheNextOnceItsClosed() {
        notices = listOf(
            PlanNotice("plan-trial-ends", Said("notice_trial_ends", date = 0), Said("notice_trial_ends_play"), true, null),
            PlanNotice("plan-shared", Said("notice_shared_paused"), Said("notice_shared_paused_detail"), false, null),
            PlanNotice("plan-free-ends", Said("notice_free_ends", date = 0), Said("notice_free_ends_detail"), true, null),
        )
        show()
        rule.onNodeWithTag("plan-notice-plan-free-ends").assertDoesNotExist()
        rule.onNode(hasTestTag("plan-notice-plan-shared") and inSight).assertExists()
        rule.onNode(inBanner("plan-trial-ends", "banner-close")).performClick()
        rule.waitForIdle()
        rule.onNode(hasTestTag("plan-notice-plan-free-ends") and inSight).assertExists()
    }

    // @feature:billing.plan-notices
    @Test
    fun noBannersDrawNothing() {
        notices = emptyList()
        show()
        rule.onNodeWithTag("plan-notice-plan-sync").assertDoesNotExist()
        rule.onNodeWithTag("banner-close").assertDoesNotExist()
    }
}
