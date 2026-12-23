package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The usage statistics' question (UsageOffer, pYYOGHqD): Share answers yes, its × no, and once
 * answered it's gone and doesn't come back (the core says when it's due, once: tests/usage.rs).
 */
class UsageOfferTest : NotesComposeTest() {
    /** The app's `usageOffer`: shown until answered, as AppViewModel.answerUsage. */
    private var offered by mutableStateOf(true)
    private val answers = mutableListOf<Boolean>()

    /** The page on screen: another one draws the question from the same state. */
    private var page by mutableStateOf(0)

    private fun show() = rule.setContent {
        EnsydoTheme {
            CompositionLocalProvider(LocalUsageOffer provides if (offered) UsageOfferView { yes -> answers += yes; offered = false } else null) {
                key(page) {
                    Box(Modifier.fillMaxSize()) {
                        LocalUsageOffer.current?.let { UsageOffer(it) }
                    }
                }
            }
        }
    }

    // @feature:onboarding.usage-stats-offer
    @Test
    fun shareSaysYes() {
        show()
        rule.onNode(hasTestTag("banner-action") and inSight).performClick()
        rule.waitForIdle()
        assertEquals(listOf(true), answers)
        rule.onNodeWithTag("usage-offer").assertDoesNotExist()
    }

    // @feature:onboarding.usage-stats-offer
    @Test
    fun itsCloseSaysNo() {
        show()
        rule.onNode(hasTestTag("banner-close") and inSight).performClick()
        rule.waitForIdle()
        assertEquals(listOf(false), answers)
        rule.onNodeWithTag("usage-offer").assertDoesNotExist()
    }

    // @feature:onboarding.usage-stats-offer
    @Test
    fun answeredItIsNotAskedAgain() {
        show()
        rule.onNode(hasContentDescription("Close") and inSight).performClick()
        rule.waitForIdle()
        // Another page draws it from the same state: nothing there.
        page++
        rule.waitForIdle()
        rule.onNodeWithTag("usage-offer").assertDoesNotExist()
        assertEquals(listOf(false), answers)
    }
}
