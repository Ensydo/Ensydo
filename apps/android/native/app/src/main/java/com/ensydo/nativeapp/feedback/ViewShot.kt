package com.ensydo.nativeapp.feedback

import android.app.Activity
import android.content.res.Resources
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.NinePatch
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Picture
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Region
import android.graphics.fonts.Font
import android.graphics.text.MeasuredText
import androidx.annotation.RequiresApi
import com.ensydo.nativeapp.R

/** The view as it's on screen, twice at the same moment: [greyed], without the user's own text and pictures, and [shown], as it is. */
class ViewShot(val greyed: Bitmap, val shown: Bitmap)

/**
 * Takes [activity]'s window (the view under the sheet: a sheet is a window of its own, so it isn't
 * in it), the web's capture-view.ts. [own]: the app's texts ([ownTexts]), which stay readable.
 * Null when it can't be, or mustn't (a screen Android keeps out of screenshots). On the main thread.
 */
// @feature:feedback.screenshot-take
internal fun viewShot(activity: Activity, own: Set<String>): ViewShot? {
    if (activity.window.attributes.flags and android.view.WindowManager.LayoutParams.FLAG_SECURE != 0) return null
    val view = activity.window.decorView
    if (view.width <= 0 || view.height <= 0) return null
    val greyed = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
    view.draw(GreyCanvas(greyed, own))
    val shown = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
    view.draw(Canvas(shown))
    return ViewShot(greyed, shown)
}

/** Names the app offers that become the user's: greyed like any other name of theirs. */
private val OFFERED = setOf(
    R.string.routine_idea_read, R.string.routine_idea_plants, R.string.routine_idea_stretch,
    R.string.guide_example_1, R.string.guide_example_2, R.string.guide_example_3,
    R.string.import_pasted_default_name,
)

/** How many ids in a row may be missing before the strings are over. */
private const val GAP = 256

/**
 * Every text of the app itself, in the language it's in now, without the user's [words]: a list
 * they called "Travel" is theirs, though the app has the same word. Blocking: some thousand of them.
 */
internal fun ownTexts(resources: Resources, words: Set<String>): Set<String> {
    val all = HashSet<String>()
    val offered = OFFERED.mapTo(HashSet()) { resources.getString(it) }
    // The strings' ids follow each other; walked by number, as a release has no names for them.
    var id = R.string.action_done and 0xFFFF.inv()
    var missing = 0
    while (missing < GAP && id and 0xFFFF != 0xFFFF) {
        val text = try {
            resources.getText(id).toString()
        } catch (_: Resources.NotFoundException) {
            null
        }
        if (text == null) missing++ else missing = 0
        if (!text.isNullOrBlank()) all += text
        id++
    }
    return all.filterTo(HashSet()) { it !in offered && it.trim() !in words }
}

/**
 * Draws on [bitmap] with every text as a grey bar and every picture as a grey box, except the texts
 * in [own] and the app's icons. It sits where everything is drawn, so nothing has to be marked as
 * private: what isn't known to be the app's own is grey. (More greyed out than needed beats less.)
 */
internal class GreyCanvas(bitmap: Bitmap, private val own: Set<String>) : Canvas(bitmap) {
    private val bar = Paint()
    private val box = Paint().apply { color = 0xFF9A9A9A.toInt() }

    /** Whether [text] as a whole is the app's: a word or a line of a longer one isn't. */
    private fun ours(text: CharSequence) = text.toString() in own

    /** A run of text [width] wide from [x] on the line at [y], in the text's colour, faint. */
    private fun bar(x: Float, y: Float, width: Float, paint: Paint) {
        bar.color = paint.color
        bar.alpha = (paint.alpha * INK).toInt()
        super.drawRect(x, y - paint.textSize * 0.8f, x + width, y + paint.textSize * 0.25f, bar)
    }

    /** A single text's own alignment moves its start. */
    private fun aligned(x: Float, y: Float, width: Float, paint: Paint) = bar(
        when (paint.textAlign) {
            Paint.Align.CENTER -> x - width / 2
            Paint.Align.RIGHT -> x - width
            else -> x
        },
        y, width, paint,
    )

    override fun drawText(text: CharArray, index: Int, count: Int, x: Float, y: Float, paint: Paint) = aligned(x, y, paint.measureText(text, index, count), paint)

    override fun drawText(text: String, x: Float, y: Float, paint: Paint) {
        if (ours(text)) super.drawText(text, x, y, paint) else aligned(x, y, paint.measureText(text), paint)
    }

    override fun drawText(text: String, start: Int, end: Int, x: Float, y: Float, paint: Paint) {
        if (ours(text)) super.drawText(text, start, end, x, y, paint) else aligned(x, y, paint.measureText(text, start, end), paint)
    }

    override fun drawText(text: CharSequence, start: Int, end: Int, x: Float, y: Float, paint: Paint) {
        if (ours(text)) super.drawText(text, start, end, x, y, paint) else aligned(x, y, paint.measureText(text, start, end), paint)
    }

    override fun drawTextRun(text: CharSequence, start: Int, end: Int, contextStart: Int, contextEnd: Int, x: Float, y: Float, isRtl: Boolean, paint: Paint) {
        if (ours(text)) super.drawTextRun(text, start, end, contextStart, contextEnd, x, y, isRtl, paint)
        else bar(x, y, paint.getRunAdvance(text, start, end, contextStart, contextEnd, isRtl, end), paint)
    }

    // A piece of a text, without the rest of it: whose it is can't be told.
    override fun drawTextRun(text: CharArray, index: Int, count: Int, contextIndex: Int, contextCount: Int, x: Float, y: Float, isRtl: Boolean, paint: Paint) =
        bar(x, y, paint.getRunAdvance(text, index, index + count, contextIndex, contextIndex + contextCount, isRtl, index + count), paint)

    @RequiresApi(29) // Only Android 10 and later draw with it.
    override fun drawTextRun(text: MeasuredText, start: Int, end: Int, contextStart: Int, contextEnd: Int, x: Float, y: Float, isRtl: Boolean, paint: Paint) =
        bar(x, y, text.getWidth(start, end), paint)

    // Ways of drawing text the app doesn't use: nothing at all.
    override fun drawGlyphs(glyphIds: IntArray, glyphIdOffset: Int, positions: FloatArray, positionOffset: Int, glyphCount: Int, font: Font, paint: Paint) = Unit

    override fun drawTextOnPath(text: CharArray, index: Int, count: Int, path: Path, hOffset: Float, vOffset: Float, paint: Paint) = Unit

    override fun drawTextOnPath(text: String, path: Path, hOffset: Float, vOffset: Float, paint: Paint) = Unit

    @Deprecated("Deprecated in Java")
    override fun drawPosText(text: CharArray, index: Int, count: Int, pos: FloatArray, paint: Paint) = Unit

    @Deprecated("Deprecated in Java")
    override fun drawPosText(text: String, pos: FloatArray, paint: Paint) = Unit

    /** An icon: Compose keeps a one-colour vector as a mask, which no photo or file is. */
    private fun icon(bitmap: Bitmap) = bitmap.config == Bitmap.Config.ALPHA_8

    override fun drawBitmap(bitmap: Bitmap, left: Float, top: Float, paint: Paint?) {
        if (icon(bitmap)) super.drawBitmap(bitmap, left, top, paint) else super.drawRect(left, top, left + bitmap.width, top + bitmap.height, box)
    }

    override fun drawBitmap(bitmap: Bitmap, src: Rect?, dst: RectF, paint: Paint?) {
        if (icon(bitmap)) super.drawBitmap(bitmap, src, dst, paint) else super.drawRect(dst, box)
    }

    override fun drawBitmap(bitmap: Bitmap, src: Rect?, dst: Rect, paint: Paint?) {
        if (icon(bitmap)) super.drawBitmap(bitmap, src, dst, paint) else super.drawRect(dst, box)
    }

    override fun drawBitmap(bitmap: Bitmap, matrix: Matrix, paint: Paint?) {
        if (icon(bitmap)) return super.drawBitmap(bitmap, matrix, paint)
        super.drawRect(RectF(0f, 0f, bitmap.width.toFloat(), bitmap.height.toFloat()).also(matrix::mapRect), box)
    }

    @Deprecated("Deprecated in Java")
    override fun drawBitmap(colors: IntArray, offset: Int, stride: Int, x: Float, y: Float, width: Int, height: Int, hasAlpha: Boolean, paint: Paint?) =
        super.drawRect(x, y, x + width, y + height, box)

    @Deprecated("Deprecated in Java")
    override fun drawBitmap(colors: IntArray, offset: Int, stride: Int, x: Int, y: Int, width: Int, height: Int, hasAlpha: Boolean, paint: Paint?) =
        super.drawRect(x.toFloat(), y.toFloat(), (x + width).toFloat(), (y + height).toFloat(), box)

    override fun drawBitmapMesh(bitmap: Bitmap, meshWidth: Int, meshHeight: Int, verts: FloatArray, vertOffset: Int, colors: IntArray?, colorOffset: Int, paint: Paint?) = Unit

    override fun drawPatch(patch: NinePatch, dst: Rect, paint: Paint?) = super.drawRect(dst, box)

    override fun drawPatch(patch: NinePatch, dst: RectF, paint: Paint?) = super.drawRect(dst, box)

    override fun drawPicture(picture: Picture) = Unit

    override fun drawPicture(picture: Picture, dst: RectF) = super.drawRect(dst, box)

    override fun drawPicture(picture: Picture, dst: Rect) = super.drawRect(dst, box)

    // A picture can fill a shape too (a round avatar).
    private fun fill(paint: Paint) = if (paint.shader is BitmapShader) box else paint

    override fun drawPaint(paint: Paint) = super.drawPaint(fill(paint))

    override fun drawRect(rect: RectF, paint: Paint) = super.drawRect(rect, fill(paint))

    override fun drawRect(r: Rect, paint: Paint) = super.drawRect(r, fill(paint))

    override fun drawRect(left: Float, top: Float, right: Float, bottom: Float, paint: Paint) = super.drawRect(left, top, right, bottom, fill(paint))

    override fun drawRoundRect(rect: RectF, rx: Float, ry: Float, paint: Paint) = super.drawRoundRect(rect, rx, ry, fill(paint))

    override fun drawRoundRect(left: Float, top: Float, right: Float, bottom: Float, rx: Float, ry: Float, paint: Paint) = super.drawRoundRect(left, top, right, bottom, rx, ry, fill(paint))

    override fun drawOval(oval: RectF, paint: Paint) = super.drawOval(oval, fill(paint))

    override fun drawOval(left: Float, top: Float, right: Float, bottom: Float, paint: Paint) = super.drawOval(left, top, right, bottom, fill(paint))

    override fun drawCircle(cx: Float, cy: Float, radius: Float, paint: Paint) = super.drawCircle(cx, cy, radius, fill(paint))

    override fun drawPath(path: Path, paint: Paint) = super.drawPath(path, fill(paint))

    override fun drawArc(oval: RectF, startAngle: Float, sweepAngle: Float, useCenter: Boolean, paint: Paint) = super.drawArc(oval, startAngle, sweepAngle, useCenter, fill(paint))

    override fun drawArc(left: Float, top: Float, right: Float, bottom: Float, startAngle: Float, sweepAngle: Float, useCenter: Boolean, paint: Paint) =
        super.drawArc(left, top, right, bottom, startAngle, sweepAngle, useCenter, fill(paint))

    override fun drawDoubleRoundRect(outer: RectF, outerRx: Float, outerRy: Float, inner: RectF, innerRx: Float, innerRy: Float, paint: Paint) =
        super.drawDoubleRoundRect(outer, outerRx, outerRy, inner, innerRx, innerRy, fill(paint))

    override fun drawDoubleRoundRect(outer: RectF, outerRadii: FloatArray, inner: RectF, innerRadii: FloatArray, paint: Paint) =
        super.drawDoubleRoundRect(outer, outerRadii, inner, innerRadii, fill(paint))

    override fun drawRegion(region: Region, paint: Paint) = super.drawRegion(region, fill(paint))

    override fun drawVertices(mode: VertexMode, vertexCount: Int, verts: FloatArray, vertOffset: Int, texs: FloatArray?, texOffset: Int, colors: IntArray?, colorOffset: Int, indices: ShortArray?, indexOffset: Int, indexCount: Int, paint: Paint) =
        super.drawVertices(mode, vertexCount, verts, vertOffset, texs, texOffset, colors, colorOffset, indices, indexOffset, indexCount, fill(paint))

    companion object {
        /** How much of a text's colour its bar keeps (the web's 22 %). */
        private const val INK = 0.22f
    }
}
