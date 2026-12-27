package com.ensydo.nativeapp.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The main button and the one beside it look the same on every page: Settings' had rounder corners (8bD84R6A). */
@Config(qualifiers = "w411dp-h914dp-xxhdpi")
class MainButtonComposeTest : NotesComposeTest() {
    private lateinit var view: View

    @Test
    fun `Settings' buttons look like every other page's`() {
        rule.setContent {
            view = LocalView.current
            EnsydoTheme {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    val wide = Modifier.fillMaxWidth()
                    PrimaryButton("Save", "main", modifier = wide) {}
                    SecondaryButton("Cancel", "second", modifier = wide) {}
                    Rippled {
                        PrimaryButton("Save", "settings-main", modifier = wide) {}
                        SecondaryButton("Cancel", "settings-second", modifier = wide) {}
                    }
                }
            }
        }
        for (tag in listOf("main", "second")) {
            val page = picture(tag)
            // Its corner is empty, its middle isn't: something was drawn.
            assertTrue(page.getPixel(0, 0) != page.getPixel(page.width / 4, page.height / 2))
            // (A corner's edge may round differently at another height; other corners differ by hundreds.)
            val other = picture("settings-$tag").pixels().zip(page.pixels()).count { (a, b) -> a != b }
            assertTrue("$tag differs in Settings: $other pixels", other < 20)
            assertEquals(with(rule.density) { 48.dp.roundToPx() }, page.height)
        }
    }

    private fun Bitmap.pixels() = IntArray(width * height).also { getPixels(it, 0, width, 0, 0, width, height) }

    private fun picture(tag: String): Bitmap {
        val at = rule.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot
        return rule.runOnIdle {
            val whole = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
            view.draw(Canvas(whole))
            Bitmap.createBitmap(whole, at.left.toInt(), at.top.toInt(), at.width.toInt(), at.height.toInt())
        }
    }
}
