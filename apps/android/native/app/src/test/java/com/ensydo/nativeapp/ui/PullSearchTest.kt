package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.PhoneTouch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlinx.coroutines.runBlocking
import org.robolectric.annotation.Config

/** Pull a phone's list down from its top to search (the web's pull-search.ts). */
@Config(qualifiers = "w412dp-h892dp")
class PullSearchTest : NotesComposeTest() {
    @Test
    fun travelIsHalfTheFingerAndArmsAtItsEnd() {
        val pull = PullTravel(arm = 80f)
        assertEquals(100f to false, pull.pull(100f))
        assertEquals(50f, pull.travel)
        // Back up: it takes what brings the travel to 0, the rest is the list's.
        assertEquals(-100f to false, pull.pull(-150f))
        assertEquals(0f, pull.travel)
        assertEquals(0f to false, pull.pull(-10f))
        assertFalse(pull.pull(158f).second)
        assertTrue(pull.pull(2f).second)
        assertEquals(1f, pull.progress)
    }

    private var opened = 0
    private lateinit var state: LazyListState

    private fun list() {
        rule.setContent {
            EnsydoTheme {
                PhoneTouch {
                    CompositionLocalProvider(LocalPullSearch provides { opened++ }) {
                        state = rememberLazyListState()
                        PullSearch(state) {
                            LazyColumn(Modifier.fillMaxSize().testTag("rows"), state) {
                                items(60) { i -> androidx.compose.foundation.layout.Box(Modifier.height(44.dp).testTag("row-$i")) }
                            }
                        }
                    }
                }
            }
        }
    }

    // @feature:search.open-shortcut
    @Test
    fun pulledAllTheWayItOpensSearch() {
        list()
        rule.onNodeWithTag("rows").performTouchInput { swipeDown(startY = top + 10f, endY = bottom - 10f, durationMillis = 400) }
        rule.waitForIdle()
        assertEquals(1, opened)
    }

    // @feature:search.open-shortcut
    @Test
    fun aShortPullOpensNothing() {
        list()
        rule.onNodeWithTag("rows").performTouchInput { swipeDown(startY = top + 10f, endY = top + 120f, durationMillis = 300) }
        rule.waitForIdle()
        assertEquals(0, opened)
    }

    // @feature:search.open-shortcut
    @Test
    fun aDragThatScrollsUpToTheTopDoesntPull() {
        list()
        rule.runOnIdle { runBlocking { state.scrollToItem(3) } }
        rule.onNodeWithTag("rows").performTouchInput { swipeDown(startY = top + 10f, endY = bottom - 10f, durationMillis = 400) }
        rule.waitForIdle()
        assertEquals(0, state.firstVisibleItemIndex)
        assertEquals(0, opened)
    }
}
