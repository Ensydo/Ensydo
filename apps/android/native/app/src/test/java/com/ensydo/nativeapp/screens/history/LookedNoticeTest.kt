package com.ensydo.nativeapp.screens.history

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/** What became of changes in a list that can only be looked at now: the banner's words, its buttons, what goes back to the core. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class LookedNoticeTest : NotesComposeTest() {
    private val told = """{"spaceId":"l1","kept":["t1","c1"],"lost":{"s1":"section","h1":"habit"},"back":true}"""
    private val json = JSONObject(
        """{"screen":"drafts","inbox":"in","drafts":[{"id":"t1","title":"Book the ferry","fate":{"viewed":true},"day":"2026-12-16","days":0,"time":"11:59","changes":[]}],
            "looked":[{"list":{"name":"Summer trip"},"kept":2,"lost":["routines","sections"],"back":true,"told":$told}]}""",
    )
    private val heard = mutableListOf<String>()

    private fun show(notice: LookedNotice = LookedNotice.listOf(json).single()) {
        rule.setContent { EnsydoTheme { LookedBanner(LookedView(notice, onShow = { heard += "drafts" }, onClose = { heard += "closed" })) } }
        rule.waitForIdle()
    }

    // @feature:share.look-only
    @Test
    fun saysWhatIsKeptWhatIsNotAndWhatIsBack() {
        show()
        rule.onNodeWithTag("banner-title").assertTextEquals(
            "You can only look at Summer trip now 2 changes weren’t sent. They’re kept in Drafts. " +
                "Not sent and not kept: routines and sections. What you moved or deleted there is back where it was.",
        )
        rule.onNodeWithTag("banner-action").performClick()
        assertEquals(listOf("closed", "drafts"), heard)
    }

    // @feature:share.look-only
    @Test
    fun withNothingInDraftsItOnlyCloses() {
        show(LookedNotice.listOf(json).single().copy(kept = 0, lost = listOf("list"), back = false))
        rule.onNodeWithTag("banner-title").assertTextEquals("You can only look at Summer trip now Not sent and not kept: the list’s name and settings.")
        rule.onNodeWithTag("banner-action").assertDoesNotExist()
        rule.onNodeWithTag("banner-close").assertIsDisplayed().performClick()
        assertEquals(listOf("closed"), heard)
    }

    /** What it told goes back as it came; its draft has no note of its own beside the banner. */
    // @feature:share.look-only
    @Test
    fun whatWasToldGoesBackToTheCore() {
        val here = DraftsModel.here(json)
        assertEquals(listOf(KeptDraft("t1", "Book the ferry", moved = false, viewed = true)), here.drafts)
        assertEquals(DraftFate(false, null, null, viewed = true), DraftsModel.parse(json).drafts.single().fate)
        val event = LookedNotice.toldEvent(here.looked.single().told, 5)
        assertEquals("lookOnlyTold", event.getString("event"))
        assertEquals(JSONObject(told).toString(), event.getJSONObject("told").toString())
    }

    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxWidth().background(LocalColors.current.background).padding(16.dp)) {
                LookedBanner(LookedView(LookedNotice.listOf(json).single(), {}, {}))
            }
        }
    }

    // @feature:share.look-only
    @Test
    fun light() = capture("looked-notice-light")

    // @feature:share.look-only
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi", fontScale = 1.5f)
    fun darkLargeGerman() = capture("looked-notice-large-german-dark")
}
