package com.ensydo.nativeapp.ui

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.robolectric.annotation.Config

/** The favourites' stars (XZb9lxV5), opened from Browse's row: two picked, light; all five and one more tapped, dark. */
class BrowseStarsScreenshotTest : NotesComposeTest() {
    // @feature:views.browse-favourites
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("browse-stars-light", 2) { rule.onNodeWithTag("favourites-add").performClick() }

    // @feature:views.browse-favourites
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("browse-stars-dark", 5) {
        rule.onNodeWithTag("favourites-edit").performClick()
        rule.onNodeWithTag("favourite-places").performScrollToNode(hasTestTag("star:reading"))
        rule.onNodeWithTag("star:reading").performClick()
        rule.onNodeWithTag("favourites-most").assertIsDisplayed()
    }

    private fun capture(name: String, picked: Int, steps: () -> Unit) {
        val favourites = BrowseFavourites(BrowseSheetScreenshotTest.FAVOURITES.take(picked), BrowseSheetScreenshotTest.PLACES)
        rule.setContent { BrowseSheetSample(BrowseSheetScreenshotTest.SAMPLE, null, BrowseSheetScreenshotTest.TILES, favourites) }
        steps()
        rule.waitForIdle()
        rule.onRoot().captureRoboImage("screenshots/$name.png")
    }
}
