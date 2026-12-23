package com.ensydo.nativeapp.screens.onboarding

import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.core.UndoToast
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.undoText
import androidx.compose.material3.Text
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The tour: Get started's step that takes it, and its banner that ends it. */
class TourTest : NotesComposeTest() {
    // @feature:onboarding.tour
    @Test
    fun getStartedOffersTheTour() {
        assertTrue(JSONObject(StartDevice(local = true, ready = true, notificationsOn = false).key()).getJSONArray("offers").toString().contains("showcase"))
        val model = StartModel(
            steps = listOf(StartStep("task", "done"), StartStep("showcase", "open")),
            done = 1, open = 1, hidden = false, begun = true, shown = true, card = "showcase", fresh = emptyList(), dateTask = null,
        )
        val taps = mutableListOf<String>()
        rule.setContent { EnsydoTheme { GetStartedView(model, folded = false, expanded = false, actions = StepActions(go = { taps += it })) } }
        rule.onNodeWithText("Start the tour").performClick()
        assertEquals(listOf("showcase"), taps)
    }

    // @feature:onboarding.tour
    @Test
    fun itsBannerEndsItAndHasNoClose() {
        var ended = 0
        rule.setContent { EnsydoTheme { TourBanner { ended++ } } }
        rule.onNodeWithTag("banner-close").assertDoesNotExist()
        rule.onNodeWithText("End the tour").performClick()
        assertEquals(1, ended)
    }

    // @feature:onboarding.tour
    @Test
    fun theToastSaysItEnded() {
        rule.setContent { EnsydoTheme { Text(undoText(UndoToast(undo = 1, kind = "tourEnded", count = 8)).orEmpty()) } }
        rule.onNodeWithText("Tour ended").assertExists()
    }
}
