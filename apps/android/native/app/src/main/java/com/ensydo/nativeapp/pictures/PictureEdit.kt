package com.ensydo.nativeapp.pictures

import androidx.compose.runtime.Immutable
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/*
 * The picture editor's model, the web's `image-edit.ts`: an edit is a list of marks on the
 * original picture's pixels, quarter turns and a crop, kept apart from the picture and only applied
 * at full size when saving (PictureRender.kt). So a big photo is never held as a big editable
 * canvas, and undo is a step back in a list of [Doc]s. Nothing here draws or touches Android.
 */

/** A point, in the original picture's pixels or on screen. */
@Immutable
data class Pt(val x: Double, val y: Double)

enum class DrawTool { Pen, Arrow, Box, Blur }

/** A mark, in the original picture's pixels; [size] is its line width there, [color] an ARGB. */
@Immutable
data class Op(val tool: DrawTool, val color: Int, val size: Double, val pts: List<Pt>) {
    val from: Pt get() = pts.first()
    val to: Pt get() = pts.last()
}

@Immutable
data class Rect(val x: Double, val y: Double, val w: Double, val h: Double)

/** Quarter turns counter-clockwise, the crop (in the turned picture's pixels) and the marks. */
@Immutable
data class Doc(val turns: Int, val crop: Rect, val ops: List<Op>)

/** A 2D affine matrix as a canvas takes it: x' = ax + cy + e, y' = bx + dy + f. */
@Immutable
data class Mat(val a: Double, val b: Double, val c: Double, val d: Double, val e: Double, val f: Double) {
    /** This after [n]: a point goes through [n] first. */
    operator fun times(n: Mat) = Mat(
        a * n.a + c * n.b,
        b * n.a + d * n.b,
        a * n.c + c * n.d,
        b * n.c + d * n.d,
        a * n.e + c * n.f + e,
        b * n.e + d * n.f + f,
    )

    operator fun invoke(p: Pt) = Pt(a * p.x + c * p.y + e, b * p.x + d * p.y + f)

    fun inverse(): Mat {
        val det = a * d - b * c
        return Mat(d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det)
    }

    /** How much it scales lengths (it only turns by quarters, mirrors and scales evenly). */
    val scale: Double get() = hypot(a, b)

    companion object {
        val Identity = Mat(1.0, 0.0, 0.0, 1.0, 0.0, 0.0)

        fun scale(s: Double) = Mat(s, 0.0, 0.0, s, 0.0, 0.0)
    }
}

/** The saved picture's long side at most (px). */
const val MAX_SIDE = 4096

/** What can be edited, as on the web: JPEG, PNG and WebP (a GIF would lose its motion). */
fun editable(type: String): Boolean = type == "image/jpeg" || type == "image/png" || type == "image/webp"

fun newDoc(width: Int, height: Int) = Doc(0, Rect(0.0, 0.0, width.toDouble(), height.toDouble()), emptyList())

/** Original pixels → the turned picture's pixels ([r]), and the turned picture's size. */
@Immutable
class Turned(val r: Mat, val w: Double, val h: Double)

fun work(turns: Int, width: Int, height: Int): Turned {
    var r = Mat.Identity
    var w = width.toDouble()
    var h = height.toDouble()
    repeat(turns % 4) {
        // A quarter turn counter-clockwise: (x, y) → (y, w − x)
        r = Mat(0.0, -1.0, 1.0, 0.0, 0.0, w) * r
        val was = w
        w = h
        h = was
    }
    return Turned(r, w, h)
}

/** [doc] turned a quarter counter-clockwise, its crop with it. */
fun rotated(doc: Doc, width: Int, height: Int): Doc {
    val c = doc.crop
    return doc.copy(turns = (doc.turns + 1) % 4, crop = Rect(c.y, work(doc.turns, width, height).w - c.x - c.w, c.h, c.w))
}

/** The biggest rect of aspect [r] (width / height) in [c], centred in it. */
fun withAspect(c: Rect, r: Double): Rect {
    var w = c.w
    var h = w / r
    if (h > c.h) {
        h = c.h
        w = h * r
    }
    return Rect(c.x + (c.w - w) / 2, c.y + (c.h - h) / 2, w, h)
}

fun isFull(c: Rect, w: Double, h: Double): Boolean =
    c.x.roundToInt() == 0 && c.y.roundToInt() == 0 && c.w.roundToInt() == w.roundToInt() && c.h.roundToInt() == h.roundToInt()

/** How a crop is grabbed: by its sides (a corner has two), or moved as a whole. */
@Immutable
data class Grip(val left: Boolean = false, val top: Boolean = false, val right: Boolean = false, val bottom: Boolean = false) {
    val moves: Boolean get() = !left && !top && !right && !bottom

    companion object {
        val Move = Grip()
    }
}

/** What a finger at [p] grabs of the crop [r] (both on screen), [reach] around its lines; null: nothing. */
fun grip(r: Rect, p: Pt, locked: Boolean, reach: Double = 28.0): Grip? {
    fun near(a: Double, b: Double) = abs(a - b) <= reach
    val inX = p.x > r.x - reach && p.x < r.x + r.w + reach
    val inY = p.y > r.y - reach && p.y < r.y + r.h + reach
    if (!inX || !inY) return null
    val top = near(p.y, r.y)
    val left = near(p.x, r.x)
    val g = Grip(left = left, top = top, right = !left && near(p.x, r.x + r.w), bottom = !top && near(p.y, r.y + r.h))
    val corner = (g.left || g.right) && (g.top || g.bottom)
    // A locked aspect resizes from the corners only.
    if (corner || (!g.moves && !locked)) return g
    return Grip.Move.takeIf { p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h }
}

/**
 * The crop [o] dragged by [d] (picture px) at [g], kept in the [w]×[h] picture, at least [least] on
 * a side, and at [aspect] (from the opposite corner) when that's locked.
 */
fun dragged(o: Rect, g: Grip, d: Pt, w: Double, h: Double, least: Double, aspect: Double?): Rect {
    if (g.moves) return o.copy(x = min(w - o.w, max(0.0, o.x + d.x)), y = min(h - o.h, max(0.0, o.y + d.y)))
    var l = o.x
    var t = o.y
    var r = o.x + o.w
    var b = o.y + o.h
    if (g.left) l = min(r - least, max(0.0, l + d.x))
    if (g.right) r = max(l + least, min(w, r + d.x))
    if (g.top) t = min(b - least, max(0.0, t + d.y))
    if (g.bottom) b = max(t + least, min(h, b + d.y))
    if (aspect != null) {
        // From the opposite corner, as big as the finger asks and the picture allows
        val ax = if (g.left) o.x + o.w else o.x
        val ay = if (g.top) o.y + o.h else o.y
        var cw = max(r - l, (b - t) * aspect)
        var ch = cw / aspect
        val maxW = if (g.left) ax else w - ax
        val maxH = if (g.top) ay else h - ay
        if (cw > maxW) {
            cw = maxW
            ch = maxW / aspect
        }
        if (ch > maxH) {
            cw = maxH * aspect
            ch = maxH
        }
        l = if (g.left) ax - cw else ax
        t = if (g.top) ay - ch else ay
        r = l + cw
        b = t + ch
    }
    return Rect(l, t, r - l, b - t)
}

/** A mark too small to mean anything (a tap with the arrow, box or blur). */
fun tiny(op: Op): Boolean = op.tool != DrawTool.Pen && hypot(op.to.x - op.from.x, op.to.y - op.from.y) < op.size * 2

/** What an edited picture is saved as. A name is content: `toString` leaves it out. */
class Output(val type: String, val name: String) {
    override fun toString() = "Output($type)"
}

/** PNG stays PNG (screenshots: sharp text), the rest becomes JPEG, its name's extension following. */
fun output(type: String, name: String): Output {
    if (type == "image/png" || type == "image/jpeg") return Output(type, name)
    val base = name.replace(Regex("""\.[^./]+$"""), "")
    return Output("image/jpeg", "${base.ifEmpty { "picture" }}.jpg")
}

/** The saved picture's size for a crop, and its scale. */
data class OutputSize(val width: Int, val height: Int, val scale: Double)

/** The saved picture's size for the crop [c]: at most [MAX_SIDE] on the long side. */
fun outputSize(c: Rect): OutputSize {
    val scale = min(1.0, MAX_SIDE / max(c.w, c.h))
    return OutputSize(max(1, (c.w * scale).roundToInt()), max(1, (c.h * scale).roundToInt()), scale)
}

/**
 * A blur's squares: [cols]×[rows] of them over the box [x], [y], [w]×[h], in the original
 * picture's pixels, so they're the same at every zoom, turn and crop, and in the saved picture.
 */
@Immutable
data class Squares(val x: Double, val y: Double, val w: Double, val h: Double, val cols: Int, val rows: Int)

/** The squares of the blur [op] on a [width]×[height] picture; null when it covers none of it. */
fun squares(op: Op, width: Int, height: Int): Squares? {
    val x = max(0.0, min(op.from.x, op.to.x))
    val y = max(0.0, min(op.from.y, op.to.y))
    val w = min(width.toDouble(), max(op.from.x, op.to.x)) - x
    val h = min(height.toDouble(), max(op.from.y, op.to.y)) - y
    if (w <= 0 || h <= 0) return null
    val cell = max(4.0, op.size * 1.2)
    return Squares(x, y, w, h, max(1, (w / cell).roundToInt()), max(1, (h / cell).roundToInt()))
}
