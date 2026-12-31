package com.ensydo.nativeapp.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onNodeWithText
import com.ensydo.nativeapp.core.BrowseSmart
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * Browse draws the Inbox and each view in its own colour (WTXPwQcz: it had them grey, the web's sidebar in
 * colour). The colours' values are the web's: packages/release view-colours.test.ts.
 */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class ViewColoursTest : NotesComposeTest() {
    private lateinit var view: View
    private lateinit var colours: EnsydoColors

    private val views = mapOf("inbox" to "Inbox", "today" to "Today", "upcoming" to "Upcoming", "assigned" to "Assigned to me", "notes" to "Notes")

    private fun show() {
        val sample = BrowseSheetScreenshotTest.SAMPLE.let { it.copy(browse = it.browse!!.copy(smart = it.browse.smart + BrowseSmart("assigned", 0, 0))) }
        rule.setContent {
            view = LocalView.current
            EnsydoTheme {
                colours = LocalColors.current
                val scope = rememberCoroutineScope()
                val cards = remember { BarCardState(scope).apply { browseH = 2400f } }
                CompositionLocalProvider(LocalNotesView provides true) {
                    // No place of these is the open one, whose row is drawn on its own ground.
                    Box(Modifier.background(colours.popover)) { BrowseCard(sample, remember { Chrome() }, cards, Place.Routines, onOpenInbox = {}, onOpenList = {}) }
                }
            }
        }
        rule.waitForIdle()
    }

    /** The colours that a row's first 48 dp, its icon, are drawn in, the most used first without the ground. */
    private fun iconOf(name: String): Int {
        val b = rule.onNodeWithText(name).getBoundsInRoot()
        val shot = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        rule.runOnIdle { view.draw(Canvas(shot)) }
        val seen = HashMap<Int, Int>()
        with(rule.density) {
            for (x in b.left.roundToPx() until (b.left.roundToPx() + 48 * density).toInt()) for (y in b.top.roundToPx() until b.bottom.roundToPx()) {
                seen.merge(shot.getPixel(x, y), 1, Int::plus)
            }
        }
        return seen.entries.sortedByDescending { it.value }[1].key
    }

    private fun check() {
        show()
        val own = views.keys.associateWith { if (it == "inbox") colours.inbox else colours.view(it) }
        assertEquals("a colour each", views.size, own.values.toSet().size)
        assertTrue("none grey", own.values.none { it == colours.mutedForeground || it == Color.Unspecified })
        for ((key, colour) in own) assertEquals(key, Integer.toHexString(colour.toArgb()), Integer.toHexString(iconOf(views.getValue(key))))
    }

    // @feature:views.sidebar
    @Test
    fun light() = check()

    // @feature:views.sidebar
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = check()
}
