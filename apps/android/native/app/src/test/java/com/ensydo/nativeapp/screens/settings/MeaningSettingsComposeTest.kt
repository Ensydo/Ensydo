package com.ensydo.nativeapp.screens.settings

import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.meaning.MeaningStatus
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Test

/** Settings › Assist & search's search by meaning (RDDu4kBq): the switch, where it stands, and its one action. */
class MeaningSettingsComposeTest : NotesComposeTest() {
    private val switched = mutableListOf<Boolean>()
    private var downloads = 0
    private var removes = 0

    private fun show(status: MeaningStatus) {
        rule.setContent {
            EnsydoTheme { MeaningGroup(status, { switched += it }, { downloads++ }, { removes++ }) }
        }
    }

    // @feature:search.by-meaning
    @Test
    fun aMissingModelOffersDownloadNowWithItsSize() {
        show(MeaningStatus.Absent(auto = false, bytes = 74_000_000))
        rule.onNodeWithTag("meaning-search").assertIsOn()
        rule.onNodeWithText("74 MB", substring = true).assertExists()
        rule.onNodeWithTag("meaning-download").performClick()
        rule.waitForIdle()
        assertEquals(1, downloads)
        assertEquals(0, count("meaning-remove"))
    }

    // @feature:search.by-meaning
    @Test
    fun indexingShowsHowFarAndOffersNoRemoveWhileOn() {
        show(MeaningStatus.Indexing(done = 40, total = 153))
        rule.onNodeWithText("40", substring = true).assertExists()
        assertEquals(0, count("meaning-download"))
        // As the web's: Remove only while it's off (on, the model would come back by itself).
        assertEquals(0, count("meaning-remove"))
    }

    // @feature:search.by-meaning
    @Test
    fun readyOffersNoRemoveWhileOn() {
        show(MeaningStatus.Ready)
        rule.onNodeWithTag("meaning-search").assertIsOn()
        assertEquals(0, count("meaning-remove"))
        assertEquals(0, count("meaning-download"))
    }

    // @feature:search.by-meaning
    @Test
    fun turningItOffGoesToTheRunnerAndAKeptModelCanStillBeRemoved() {
        show(MeaningStatus.Off(present = true))
        rule.onNodeWithTag("meaning-search").assertIsOff().performClick()
        rule.waitForIdle()
        assertEquals(listOf(true), switched)
        rule.onNodeWithTag("meaning-remove").performClick()
        rule.waitForIdle()
        assertEquals(1, removes)
    }

    // @feature:search.by-meaning
    @Test
    fun offWithoutAModelOffersNothingToDo() {
        show(MeaningStatus.Off(present = false))
        assertEquals(0, count("meaning-remove"))
        assertEquals(0, count("meaning-download"))
        assertEquals(1, count("meaning-status"))
    }

    // A phone Android calls low on memory: the switch can't be turned on, and the row says why.
    // @feature:search.by-meaning
    @Test
    fun aPhoneLowOnMemorySaysWhyAndCantTurnItOn() {
        show(MeaningStatus.LowMemory)
        rule.onNodeWithTag("meaning-search").assertIsOff().assertIsNotEnabled().performClick()
        rule.waitForIdle()
        assertEquals(emptyList<Boolean>(), switched)
        rule.onNodeWithText("too little memory", substring = true).assertExists()
        assertEquals(0, count("meaning-download"))
        assertEquals(0, count("meaning-remove"))
    }
}
