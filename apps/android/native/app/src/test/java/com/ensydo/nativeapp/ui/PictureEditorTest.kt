package com.ensydo.nativeapp.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.pictures.DrawTool
import com.ensydo.nativeapp.pictures.EditTab
import com.ensydo.nativeapp.pictures.PictureSession
import com.ensydo.nativeapp.pictures.Pt
import com.ensydo.nativeapp.pictures.loadPicture
import com.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private fun session(): PictureSession {
    // A picture: sky, a sun, a hill, and a line of "text".
    val b = Bitmap.createBitmap(800, 600, Bitmap.Config.ARGB_8888)
    val c = Canvas(b)
    fun paint(ink: Long) = Paint().apply { color = ink.toInt(); isAntiAlias = true }
    c.drawColor(0xFF7FB8E6.toInt())
    c.drawCircle(600f, 140f, 70f, paint(0xFFFFD25A))
    c.drawCircle(300f, 1000f, 650f, paint(0xFF4E9A5B))
    for (i in 0 until 14) c.drawRect(120f + i * 22, 430f, 132f + i * 22, 460f, paint(0xFF1B1B1B))
    val f = File.createTempFile("picture", ".png").apply { deleteOnExit() }
    f.outputStream().use { b.compress(Bitmap.CompressFormat.PNG, 100, it) }
    return PictureSession("task", "a1", "t1.plain", f, "Holiday.png", "image/png", comment = false).apply { loaded(loadPicture(f)!!) }
}

/** The editor's buttons and the fingers on its picture. */
// @feature:attachments.edit-picture
@Config(qualifiers = "w412dp-h892dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PictureEditorTest : NotesComposeTest() {
    private val s = session()
    private var saved = 0
    private var closed = 0

    private fun show() = rule.setContent {
        EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) { PictureEditor(s, onSave = { saved++ }, onDone = { closed++ }) }
    }

    private fun tap(tag: String) = rule.onNodeWithTag(tag).performClick()

    @Test
    fun drawnUndoneRedoneAndSaved() {
        show()
        rule.onNodeWithTag("picture-editor-undo").assertIsNotEnabled()
        tap("picture-editor-draw")
        rule.onNodeWithTag("picture-editor-tool-Pen").assertIsSelected()
        rule.onNodeWithTag("picture-editor-canvas").performTouchInput {
            down(center)
            moveBy(Offset(200f, 0f))
            moveBy(Offset(0f, 100f))
            up()
        }
        rule.waitForIdle()
        assertEquals(1, s.doc.ops.size)
        tap("picture-editor-undo")
        assertFalse(s.changed)
        tap("picture-editor-redo")
        assertTrue(s.changed)
        tap("picture-editor-save")
        assertEquals(1, saved)
    }

    @Test
    fun cancelAsksOnlyWithEdits() {
        show()
        tap("picture-editor-cancel")
        assertEquals(1, closed)
        tap("picture-editor-crop")
        tap("picture-editor-rotate")
        tap("picture-editor-cancel")
        assertEquals(1, closed)
        tap("picture-editor-keep")
        assertFalse(s.confirming)
        tap("picture-editor-cancel")
        tap("picture-editor-discard")
        assertEquals(2, closed)
    }

    @Test
    fun aColourIsPickedFromThePalette() {
        show()
        tap("picture-editor-draw")
        tap("picture-editor-colour")
        tap("picture-editor-ink-${com.ensydo.nativeapp.R.string.color_blue}")
        assertEquals(PictureSession.INKS[5], s.color)
        rule.onNodeWithTag("picture-editor-tool-Pen").assertIsDisplayed()
        tap("picture-editor-width")
        assertEquals(12.0, s.width, 0.0)
    }

    // @feature:attachments.edit-picture-pinch
    @Test
    fun twoFingersPinchAndTalkBackZooms() {
        show()
        tap("picture-editor-draw")
        val before = s.toScreen().scale
        rule.onNodeWithTag("picture-editor-canvas").performTouchInput {
            down(0, center - Offset(100f, 0f))
            down(1, center + Offset(100f, 0f))
            moveTo(0, center - Offset(200f, 0f))
            moveTo(1, center + Offset(200f, 0f))
            up(0)
            up(1)
        }
        rule.waitForIdle()
        assertEquals(2 * before, s.toScreen().scale, 0.01 * before)
        assertTrue(s.doc.ops.isEmpty())
        val actions = rule.onNodeWithTag("picture-editor-canvas").fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions)!!
        assertEquals(listOf("Zoom in", "Zoom out"), actions.map { it.label })
        rule.runOnIdle { actions.last().action() }
        assertEquals(before, s.toScreen().scale, 0.01 * before)
    }

    @Test
    fun aGestureTheSystemTakesDrawsNothing() {
        show()
        tap("picture-editor-draw")
        rule.onNodeWithTag("picture-editor-canvas").performTouchInput {
            down(center)
            moveBy(Offset(200f, 0f))
            cancel()
        }
        rule.waitForIdle()
        assertFalse(s.canUndo)
    }
}

/** The editor as it looks: just opened, cropping, drawing, the colours, on a narrow phone with big letters. */
// @feature:attachments.edit-picture
@org.junit.runner.RunWith(org.robolectric.RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PictureEditorScreenshotTest {
    // The session is made before the composition: made in it, its own changes would compose it again for ever.
    private fun shot(name: String, s: PictureSession) = captureRoboImage("screenshots/picture-editor-$name.png") {
        EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) { PictureEditor(s, {}, {}) }
    }

    private fun PictureSession.drag(from: Pt, to: Pt) {
        val m = toScreen()
        down(1, m(from))
        for (i in 1..10) move(1, m(Pt(from.x + (to.x - from.x) * i / 10, from.y + (to.y - from.y) * i / 10)))
        up(1)
    }

    private fun drawn() = session().apply {
        measured(412.0, 700.0)
        choose(DrawTool.Arrow)
        drag(Pt(300.0, 300.0), Pt(520.0, 180.0))
        choose(DrawTool.Box)
        drag(Pt(500.0, 40.0), Pt(700.0, 240.0))
        choose(DrawTool.Blur)
        drag(Pt(100.0, 420.0), Pt(440.0, 470.0))
        choose(DrawTool.Pen)
    }

    @Test
    @Config(qualifiers = "w412dp-h892dp-xxhdpi")
    fun draw() = shot("draw", drawn())

    @Test
    @Config(qualifiers = "w412dp-h892dp-xxhdpi")
    fun crop() = shot("crop", drawn().apply { choose(EditTab.Crop); lock(1.0) })

    @Test
    @Config(qualifiers = "w320dp-h560dp-xxhdpi", fontScale = 1.5f)
    fun narrow() = shot("narrow", session().apply { choose(DrawTool.Blur) })

    @Test
    @Config(qualifiers = "w320dp-h560dp-xxhdpi")
    fun colours() = shot("colours", session().apply { choose(DrawTool.Pen); palette = true })
}
