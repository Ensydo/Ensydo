package com.ensydo.nativeapp.feedback

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import android.view.WindowManager
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageShader
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Camera
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** What Take screenshot takes: whatever isn't the app's own is grey, however it's drawn. */
// @feature:feedback.screenshot-take
@Config(qualifiers = "w412dp-h915dp-xhdpi")
class ViewShotTest : NotesComposeTest() {
    private val at = mutableMapOf<String, Rect>()

    private fun Modifier.named(name: String) = onGloballyPositioned { at[name] = it.boundsInRoot() }

    /** Whether [name]'s part of [picture] has a pixel [ink] is true of. */
    private fun has(picture: Bitmap, name: String, ink: (Int) -> Boolean): Boolean {
        val r = at.getValue(name)
        for (y in r.top.toInt() until r.bottom.toInt()) for (x in r.left.toInt() until r.right.toInt()) if (ink(picture.getPixel(x, y))) return true
        return false
    }

    private val dark = { c: Int -> android.graphics.Color.red(c) < 90 }
    private val magenta = { c: Int -> android.graphics.Color.red(c) > 200 && android.graphics.Color.green(c) < 80 }

    @Test
    fun whatIsNotTheAppsOwnIsGrey() {
        val photo = Bitmap.createBitmap(40, 40, Bitmap.Config.ARGB_8888).apply { eraseColor(android.graphics.Color.MAGENTA) }.asImageBitmap()
        val black = Type.row.copy(color = Color.Black)
        lateinit var activity: Activity
        rule.setContent {
            activity = LocalActivity.current!!
            EnsydoTheme {
                val today = stringResource(R.string.action_done)
                val long = stringResource(R.string.feedback_card_desc)
                Column(Modifier.fillMaxSize().background(Color.White).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Txt(today, Type.row, Color.Black, Modifier.named("own"))
                    Txt(long, Type.row, Color.Black, Modifier.width(200.dp).named("own-wrapped"), maxLines = 9)
                    Ico(LucidePaths.Camera, Color.Black, modifier = Modifier.named("own-icon"))
                    Txt("Call the clinic", Type.row, Color.Black, Modifier.named("title"))
                    Txt("Call the clinic about the results of last week", Type.row, Color.Black, Modifier.width(120.dp).named("cut"))
                    // A word of the app's inside the user's, styled, on a line of its own, and beside another script.
                    BasicText(buildAnnotatedString { append("Clinic "); withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(today) } }, Modifier.named("styled"), style = black)
                    BasicText("Clinic\n$today", Modifier.named("line"), style = black)
                    BasicText("\u05E7\u05DC\u05D9\u05E0\u05D9\u05E7\u05D4 $today", Modifier.named("rtl"), style = black)
                    Txt("Said another way", Type.row, Color.Black, Modifier.clearAndSetSemantics { }.graphicsLayer { alpha = 0.99f }.named("unspoken"))
                    BasicTextField("Typed", {}, Modifier.named("typed"), textStyle = black)
                    Txt(stringResource(R.string.routine_idea_read), Type.row, Color.Black, Modifier.named("offered"))
                    // A list the user called as something in the app is called.
                    Txt(stringResource(R.string.icons_cat_travel), Type.row, Color.Black, Modifier.named("theirs"))
                    Image(photo, null, Modifier.size(40.dp).clip(CircleShape).named("picture"))
                    androidx.compose.foundation.layout.Box(Modifier.size(40.dp).background(ShaderBrush(ImageShader(photo)), CircleShape).named("shader"))
                }
            }
        }
        rule.waitForIdle()
        val own = ownTexts(activity.resources, setOf("Travel"))
        assertTrue(activity.getString(R.string.action_done) in own && activity.getString(R.string.feedback_show_text) in own && own.size > 1000)
        assertTrue(activity.getString(R.string.icons_cat_travel) in ownTexts(activity.resources, emptySet()))
        val shot = rule.runOnIdle { viewShot(activity, own)!! }
        assertEquals(shot.greyed.width to shot.greyed.height, shot.shown.width to shot.shown.height)
        for (name in listOf("own", "own-wrapped", "own-icon")) assertTrue(name, has(shot.greyed, name, dark))
        for (name in listOf("title", "cut", "styled", "line", "rtl", "unspoken", "typed", "offered", "theirs")) {
            assertTrue("$name is there", has(shot.shown, name, dark))
            assertFalse("$name can be read", has(shot.greyed, name, dark))
            assertTrue("$name leaves no bar", has(shot.greyed, name) { it != android.graphics.Color.WHITE })
        }
        for (name in listOf("picture", "shader")) {
            assertTrue("$name is there", has(shot.shown, name, magenta))
            assertFalse("$name shows", has(shot.greyed, name, magenta))
        }
        // A screen Android keeps out of screenshots stays out of this one.
        rule.runOnIdle {
            activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            assertNull(viewShot(activity, own))
            activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
    }

    /** A shape a picture fills is a box, whichever call draws it. */
    @Test
    fun aPictureInAnyShapeIsGrey() {
        val photo = Bitmap.createBitmap(40, 40, Bitmap.Config.ARGB_8888).apply { eraseColor(android.graphics.Color.MAGENTA) }
        val filled = Paint().apply { shader = BitmapShader(photo, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP) }
        val all = RectF(0f, 0f, 40f, 40f)
        val hole = RectF(18f, 18f, 22f, 22f)
        val shapes = mapOf<String, Canvas.() -> Unit>(
            "arc" to { drawArc(all, 0f, 300f, true, filled) },
            "arc, by its sides" to { drawArc(0f, 0f, 40f, 40f, 0f, 300f, true, filled) },
            "ring" to { drawDoubleRoundRect(all, 4f, 4f, hole, 1f, 1f, filled) },
            "ring, by its corners" to { drawDoubleRoundRect(all, FloatArray(8) { 4f }, hole, FloatArray(8) { 1f }, filled) },
        )
        for ((name, draw) in shapes) {
            fun drawn(on: (Bitmap) -> Canvas) = Bitmap.createBitmap(40, 40, Bitmap.Config.ARGB_8888).also { on(it).draw() }.getPixel(20, 8)
            assertTrue("$name is there", magenta(drawn(::Canvas)))
            assertEquals(name, 0xFF9A9A9A.toInt(), drawn { GreyCanvas(it, emptySet()) })
        }
    }
}
