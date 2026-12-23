package com.ensydo.nativeapp.picture

import androidx.compose.runtime.Immutable
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/*
 * The picture editor's model, the web's `lib/image-edit.ts`: an edit is a list of marks on the
 * original picture's pixels, quarter turns and a crop, kept apart from the picture and only applied
 * at full size when saving ([PicturePaint]). So a big photo is never held as a big editable
 * canvas, and undo is a step back in a list of [PictureDoc]s.
 */

@Immutable
data class Pt(val x: Double, val y: Double) {
    operator fun plus(o: Pt) = Pt(x + o.x, y + o.y)
    operator fun minus(o: Pt) = Pt(x - o.x, y - o.y)
    fun length() = hypot(x, y)
}

enum class DrawTool { Pen, Arrow, Box, Blur, /** Solid black, Send feedback's only. */ Black }

/** A mark, in the original picture's pixels; [size] is its line's width there. Never changed once made. */
@Immutable
class Mark(val tool: DrawTool, /** ARGB. */ val color: Int, val size: Double, val pts: List<Pt>) {
    val from get() = pts.first()
    val to get() = pts.last()

    /** Too small to mean anything: a tap with the arrow or box (a blur's [size] is its squares', which says nothing about that). */
    val tiny get() = (tool == DrawTool.Arrow || tool == DrawTool.Box) && (to - from).length() < size * 2
}

@Immutable
data class Area(val x: Double, val y: Double, val w: Double, val h: Double)

/** Quarter [turns] counter-clockwise, the [crop] (in the turned picture's pixels) and the [marks]. */
@Immutable
data class PictureDoc(val turns: Int, val crop: Area, val marks: List<Mark>) {
    constructor(width: Int, height: Int) : this(0, Area(0.0, 0.0, width.toDouble(), height.toDouble()), emptyList())

    /** Turned a quarter counter-clockwise, its crop with it; the picture is [width]×[height]. */
    fun rotated(width: Int, height: Int): PictureDoc {
        val w = turned(turns, width, height).w
        return copy(turns = (turns + 1) % 4, crop = Area(crop.y, w - crop.x - crop.w, crop.h, crop.w))
    }
}

/** A 2D affine matrix as the web's canvas takes it: x' = ax + cy + e, y' = bx + dy + f. */
@Immutable
data class Affine(val a: Double, val b: Double, val c: Double, val d: Double, val e: Double, val f: Double) {
    /** This after [n]: a point goes through [n] first. */
    operator fun times(n: Affine) = Affine(
        a * n.a + c * n.b,
        b * n.a + d * n.b,
        a * n.c + c * n.d,
        b * n.c + d * n.d,
        a * n.e + c * n.f + e,
        b * n.e + d * n.f + f,
    )

    fun at(p: Pt) = Pt(a * p.x + c * p.y + e, b * p.x + d * p.y + f)

    fun inverse(): Affine {
        val det = a * d - b * c
        return Affine(d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det)
    }

    /** How much it scales lengths (the editor only turns by quarters and scales evenly). */
    val scale get() = hypot(a, b)

    companion object {
        val Same = Affine(1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
        fun scaled(s: Double, e: Double = 0.0, f: Double = 0.0) = Affine(s, 0.0, 0.0, s, e, f)
    }
}

/** Original pixels to the turned picture's ([matrix]), and the turned picture's size. */
@Immutable
data class Turned(val matrix: Affine, val w: Double, val h: Double)

fun turned(turns: Int, width: Int, height: Int): Turned {
    var t = Turned(Affine.Same, width.toDouble(), height.toDouble())
    // A quarter turn counter-clockwise: (x, y) to (y, w - x).
    repeat(turns % 4) { t = Turned(Affine(0.0, -1.0, 1.0, 0.0, 0.0, t.w) * t.matrix, t.h, t.w) }
    return t
}

/** The biggest rectangle of aspect [r] (width / height) in this one, centred in it. */
fun Area.withAspect(r: Double): Area {
    var nw = w
    var nh = nw / r
    if (nh > h) {
        nh = h
        nw = nh * r
    }
    return Area(x + (w - nw) / 2, y + (h - nh) / 2, nw, nh)
}

fun Area.isFull(w: Double, h: Double) =
    x.roundToInt() == 0 && y.roundToInt() == 0 && this.w.roundToInt() == w.roundToInt() && this.h.roundToInt() == h.roundToInt()

/** How a crop is grabbed: its sides (a corner is two), or [move]d as a whole. */
@Immutable
data class Grip(val left: Boolean = false, val top: Boolean = false, val right: Boolean = false, val bottom: Boolean = false) {
    val move get() = this == Move

    companion object {
        val Move = Grip()
    }
}

/** What a finger at [p] grabs of the crop [r] (both on screen), [reach] around its lines; null: nothing. */
fun gripOf(r: Area, p: Pt, locked: Boolean, reach: Double): Grip? {
    if (p.x <= r.x - reach || p.x >= r.x + r.w + reach || p.y <= r.y - reach || p.y >= r.y + r.h + reach) return null
    fun near(a: Double, b: Double) = abs(a - b) <= reach
    val top = near(p.y, r.y)
    val left = near(p.x, r.x)
    val g = Grip(left, top, right = !left && near(p.x, r.x + r.w), bottom = !top && near(p.y, r.y + r.h))
    val corner = (g.left || g.right) && (g.top || g.bottom)
    // A locked aspect resizes from the corners only.
    if (!g.move && (corner || !locked)) return g
    val inside = p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h
    return if (inside) Grip.Move else null
}

/**
 * This crop dragged by [by] (picture px) at [g], kept in the [w]×[h] picture, at least [min] on a
 * side, and at [aspect] (from the opposite corner) when that's locked.
 */
fun Area.dragged(g: Grip, by: Pt, w: Double, h: Double, min: Double, aspect: Double?): Area {
    if (g.move) return copy(x = min(w - this.w, max(0.0, x + by.x)), y = min(h - this.h, max(0.0, y + by.y)))
    var l = x
    var t = y
    var r = x + this.w
    var b = y + this.h
    if (g.left) l = min(r - min, max(0.0, l + by.x))
    if (g.right) r = max(l + min, min(w, r + by.x))
    if (g.top) t = min(b - min, max(0.0, t + by.y))
    if (g.bottom) b = max(t + min, min(h, b + by.y))
    // A crop smaller than [min] already (a tiny picture) never grows out of it.
    l = max(0.0, l); t = max(0.0, t); r = min(w, r); b = min(h, b)
    if (aspect != null) {
        // From the opposite corner, as big as the finger asks and the picture allows.
        val ax = if (g.left) x + this.w else x
        val ay = if (g.top) y + this.h else y
        var nw = max(r - l, (b - t) * aspect)
        var nh = nw / aspect
        val maxW = if (g.left) ax else w - ax
        val maxH = if (g.top) ay else h - ay
        if (nw > maxW) {
            nw = maxW
            nh = maxW / aspect
        }
        if (nh > maxH) {
            nw = maxH * aspect
            nh = maxH
        }
        l = if (g.left) ax - nw else ax
        t = if (g.top) ay - nh else ay
        r = l + nw
        b = t + nh
    }
    return Area(l, t, r - l, b - t)
}

/** What an edited picture is saved as. */
@Immutable
data class PictureOutput(val type: String, val name: String)

/** The saved picture's size for a crop and its scale. */
@Immutable
data class OutputSize(val width: Int, val height: Int, val scale: Double)

object PictureFormat {
    /** The saved picture's long side at most (px). */
    const val MAX_SIDE = 4096

    /** What can be edited (not HEIC, as on the web; a GIF would lose its motion). */
    fun editable(type: String) = type == "image/jpeg" || type == "image/png" || type == "image/webp"

    /** A PNG stays a PNG (screenshots: sharp text), the rest becomes a JPEG, its name's extension following. */
    fun output(type: String, name: String): PictureOutput {
        if (type == "image/png" || type == "image/jpeg") return PictureOutput(type, name)
        val base = name.replace(Regex("\\.[^./]+$"), "")
        return PictureOutput("image/jpeg", "${base.ifEmpty { "picture" }}.jpg")
    }

    fun size(crop: Area): OutputSize {
        val scale = min(1.0, MAX_SIDE / max(crop.w, crop.h))
        return OutputSize(max(1, (crop.w * scale).roundToInt()), max(1, (crop.h * scale).roundToInt()), scale)
    }
}
