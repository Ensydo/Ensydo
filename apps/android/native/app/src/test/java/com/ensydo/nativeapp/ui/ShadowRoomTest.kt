package com.ensydo.nativeapp.ui

import android.graphics.Canvas
import android.view.View
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import androidx.core.graphics.createBitmap
import androidx.core.graphics.get
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertNotEquals
import org.junit.Test
import org.robolectric.annotation.Config

/** A card that fades in has its shadow all the way, not cut off at its edges (1SXsBHPp). */
@Config(qualifiers = "w412dp-h915dp-mdpi")
class ShadowRoomTest : NotesComposeTest() {
    // @feature:views.options
    @Test
    fun aHeaderCardFadesInWithItsShadow() {
        lateinit var view: View
        var open by mutableStateOf(false)
        rule.mainClock.autoAdvance = false
        rule.setContent {
            view = LocalView.current
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    HeaderCard(open, {}) { Box(Modifier.testTag("inside").size(200.dp)) }
                }
            }
        }
        rule.runOnUiThread { open = true }
        await {
            rule.mainClock.advanceTimeByFrame()
            count("inside") == 1
        }
        rule.mainClock.advanceTimeBy(EnsydoTokens.duration.menuIn / 3L)
        val card = rule.onNodeWithTag("inside").fetchSemanticsNode().boundsInRoot
        val shot = createBitmap(view.width, view.height)
        rule.runOnUiThread { view.draw(Canvas(shot)) }
        // Above the card (its padding is 6 dp), against the page far from it.
        assertNotEquals(shot[20, 700], shot[card.left.toInt() + 60, card.top.toInt() - 10])
    }
}
