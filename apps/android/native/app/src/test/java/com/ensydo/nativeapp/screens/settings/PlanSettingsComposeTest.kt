package com.ensydo.nativeapp.screens.settings

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.plan.PlanPage
import com.ensydo.nativeapp.plan.Said
import com.ensydo.nativeapp.plan.TrialDays
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Settings › Plan where nothing is sold (the web's `PlanSettings.svelte` in its Play build): the
 * plan's state as the core says it, the trial's days, and its offer's button, which is off while the
 * trial starts and says so when it couldn't.
 */
class PlanSettingsComposeTest : NotesComposeTest() {
    private val day = 86_400_000L
    private val until = 1_798_761_600_000L

    private val offered = PlanPage(
        listOf(Said("plan_none")),
        Said("plan_none_desc"),
        null,
        null,
        Said("sync_trial_go", days = 14) to Said("sync_trial_note_play", date = until),
    )

    private var starting by mutableStateOf(false)
    private var failed by mutableStateOf(false)
    private var starts = 0

    private fun show(page: PlanPage) = rule.setContent {
        EnsydoTheme { PlanSettings(PlanSettingsView(page, starting, failed) { starts++; starting = true }) }
    }

    // @feature:billing.trial
    @Test
    fun theOffersButtonStartsTheTrialOnce() {
        show(offered)
        rule.onNodeWithTag("plan-trial-go").assertTextContains("Start 14-day free trial").assertIsEnabled().performClick()
        rule.waitForIdle()
        assertEquals(1, starts)
        rule.onNodeWithTag("plan-trial-go").assertIsNotEnabled()
        rule.onNodeWithTag("plan-trial-failed").assertDoesNotExist()
    }

    // @feature:billing.trial
    @Test
    fun aTrialThatCouldntStartSaysSo() {
        failed = true
        show(offered)
        rule.onNodeWithTag("plan-trial-failed").assertIsDisplayed()
        rule.onNodeWithTag("plan-trial-go").assertIsEnabled()
    }

    // @feature:billing.plan
    @Test
    fun onTheTrialShowsItsDaysAndWhatComesAfter() {
        show(
            PlanPage(
                listOf(Said("plan_free_until", date = until)),
                Said("plan_trial_play"),
                TrialDays(3, until - 14 * day, until, 786),
                Said("plan_trial_after", date = until),
                null,
            ),
        )
        rule.onNodeWithTag("plan-state").assertIsDisplayed()
        rule.onNodeWithTag("trial-days-left").assertTextContains("3 days left")
        rule.onNodeWithTag("plan-trial-after").assertIsDisplayed()
        rule.onNodeWithTag("plan-trial-offer").assertDoesNotExist()
    }

    // @feature:billing.plan
    @Test
    fun showsThePlansState() {
        show(PlanPage(listOf(Said("plan_paused")), Said("plan_paused_desc"), null, null, null))
        rule.onNodeWithTag("plan-state").assertTextContains("Paused")
        rule.onNodeWithTag("plan-trial").assertDoesNotExist()
        rule.onNodeWithTag("plan-trial-offer").assertDoesNotExist()
    }
}
