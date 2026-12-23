package com.ensydo.nativeapp.picture

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.AnimationsChoice
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The picture editor's screen: its tabs and tools with fingers, and how it looks. */
// @feature:attachments.edit-picture
@Config(qualifiers = "w412dp-h892dp-xxhdpi")
class PictureEditorTest : NotesComposeTest() {
    private val landscape = Bitmap.createBitmap(800, 500, Bitmap.Config.ARGB_8888).also { b ->
        val c = Canvas(b)
        c.drawColor(0xFF7FB8E6.toInt())
        c.drawCircle(600f, 140f, 70f, Paint().apply { color = 0xFFFFD25A.toInt(); isAntiAlias = true })
        c.drawCircle(300f, 900f, 600f, Paint().apply { color = 0xFF4E9A5B.toInt(); isAntiAlias = true })
        c.drawText("Gate 14, seat 7C", 60f, 90f, Paint().apply { color = 0xFF111111.toInt(); textSize = 44f; isAntiAlias = true })
    }
    private val edit = PictureEdit(800, 500)
    private var left = 0
    private var saved = 0

    private fun show(hint: String? = null) = rule.setContent {
        EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) {
            PictureEditor(edit, PicturePaint(PictureSource(landscape, Affine.Same, 800, 500)), onLeave = { left++ }, hint = hint) { saved++ }
        }
    }

    private fun tap(tag: String) = rule.onNodeWithTag(tag).performClick()

    private fun drag(from: Offset, to: Offset) = rule.onNodeWithTag("picture-canvas").performTouchInput {
        fun at(o: Offset) = Offset(width * o.x, height * o.y)
        down(at(from))
        for (i in 1..8) moveTo(at(from) + (at(to) - at(from)) * (i / 8f))
        up()
    }

    private fun shot(name: String) = rule.onRoot().captureRoboImage("screenshots/$name.png")

    @Test
    fun drawing() {
        show()
        tap("picture-draw")
        tap("picture-tool-blur")
        drag(Offset(.1f, .37f), Offset(.52f, .43f))
        tap("picture-tool-arrow")
        rule.onNodeWithTag("picture-tool-arrow").assertIsSelected()
        drag(Offset(.35f, .6f), Offset(.68f, .47f))
        tap("picture-tool-box")
        tap("picture-colour")
        shot("picture-editor-colours")
        tap("picture-colour-5")
        drag(Offset(.62f, .37f), Offset(.85f, .5f))
        assertEquals(listOf(DrawTool.Blur, DrawTool.Arrow, DrawTool.Box), edit.doc.marks.map { it.tool })
        assertEquals(PictureEdit.COLORS[5], edit.doc.marks.last().color)
        shot("picture-editor-draw")
        tap("picture-undo")
        assertEquals(2, edit.doc.marks.size)
        tap("picture-redo")
        assertEquals(3, edit.doc.marks.size)
        tap("picture-save")
        assertEquals(1, saved)
    }

    // @feature:feedback.screenshot-redact
    @Test
    fun blackingOutHasNoOtherTools() {
        show("Drag over anything private to black it out. Only this copy is sent.")
        assertEquals(listOf(0, 0, 0), listOf("picture-draw", "picture-crop", "picture-tool-pen").map(::count))
        drag(Offset(.1f, .36f), Offset(.55f, .44f))
        assertEquals(1, edit.blackedOut.size)
        shot("picture-editor-black-out")
        tap("picture-save")
        assertEquals(1, saved)
    }

    @Test
    fun cropping() {
        show()
        rule.onNodeWithTag("picture-undo").assertIsNotEnabled()
        tap("picture-crop")
        shot("picture-editor-crop")
        tap("picture-aspect-1.0")
        assertEquals(Area(150.0, 0.0, 500.0, 500.0), edit.doc.crop)
        tap("picture-rotate")
        assertEquals(1, edit.doc.turns)
        tap("picture-reset")
        assertFalse(edit.changed)
    }

    // @feature:attachments.edit-picture-pinch
    @Test
    fun twoFingersZoomAndDrawNothing() {
        show()
        tap("picture-draw")
        val before = edit.toScreen().scale
        rule.onNodeWithTag("picture-canvas").performTouchInput {
            down(0, center - Offset(100f, 0f))
            down(1, center + Offset(100f, 0f))
            for (i in 1..5) {
                moveTo(0, center - Offset(100f + 20 * i, 0f))
                moveTo(1, center + Offset(100f + 20 * i, 0f))
            }
            up(0)
            up(1)
        }
        assertEquals(2.0, edit.toScreen().scale / before, 0.01)
        assertFalse(edit.changed)
    }

    @Test
    fun aTouchTheSystemTakesAwayDrawsNothing() {
        show()
        tap("picture-draw")
        rule.onNodeWithTag("picture-canvas").performTouchInput {
            down(center)
            moveTo(center + Offset(80f, 40f))
            cancel()
        }
        assertNull(edit.live)
        assertFalse(edit.changed)
    }

    @Test
    fun closingAsksBeforeEditsAreLost() {
        show()
        tap("picture-crop")
        tap("picture-rotate")
        tap("picture-close")
        assertEquals(0, left)
        tap("picture-keep")
        assertTrue(edit.changed)
        tap("picture-close")
        tap("picture-discard")
        assertEquals(1, left)
    }
}
