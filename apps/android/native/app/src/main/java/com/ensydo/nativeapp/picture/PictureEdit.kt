package com.ensydo.nativeapp.picture

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * The picture editor's state (the web's ImageEditor.svelte): the [doc] with its undo and redo, the
 * tool, and the fingers on the canvas: one draws or moves the crop, two pinch and pan. In the
 * canvas's pixels, [dp] of them a dp. The picture is [width]×[height]. It may start with parts
 * [blackedOut] before, and go on from the ones there were [now]; each is a step to undo.
 */
@Stable
class PictureEdit(val width: Int, val height: Int, blackedOut: List<Area> = emptyList(), now: List<Area> = blackedOut) {
    private val start = PictureDoc(width, height).let { it.copy(marks = blackedOut.map(::black)) }

    /** A blur's square, in picture px: from the whole picture's size, so zooming in on a number to cover it doesn't make the squares small enough to read it. */
    private val blurSquare = min(max(width, height) / 50.0, min(width, height) / 20.0)

    var doc by mutableStateOf(if (now == blackedOut) start else start.copy(marks = now.map(::black)))
        private set
    private var past by mutableStateOf(doc.marks.indices.map { doc.copy(marks = doc.marks.take(it)) })
    private var future by mutableStateOf(emptyList<PictureDoc>())
    val canUndo get() = past.isNotEmpty()
    val canRedo get() = future.isNotEmpty()

    /** The parts blacked out, in the picture's pixels. */
    val blackedOut: List<Area>
        get() = doc.marks.filter { it.tool == DrawTool.Black }.map {
            val l = min(it.from.x, it.to.x).coerceIn(0.0, width.toDouble())
            val t = min(it.from.y, it.to.y).coerceIn(0.0, height.toDouble())
            Area(l, t, max(it.from.x, it.to.x).coerceIn(l, width.toDouble()) - l, max(it.from.y, it.to.y).coerceIn(t, height.toDouble()) - t)
        }.filter { it.w > 0 && it.h > 0 }

    /** Told after each change that's a step to undo, and each step back or forth. */
    var onStep: () -> Unit = {}

    /** Whether saving would change the picture. */
    val changed get() = doc != start

    /** The tab: none at first, so a finger doesn't draw before a tool is picked. */
    enum class Tab { Crop, Draw }

    var tab by mutableStateOf<Tab?>(null)
        private set

    /** Draw remembers its tool. */
    var tool by mutableStateOf(DrawTool.Pen)
        private set
    var color by mutableStateOf(COLORS.first())
        private set

    /** The line's width on screen when drawn (dp). */
    var size by mutableStateOf(SIZES[1])
        private set

    /** The crop's locked width / height; null: free. */
    var aspect by mutableStateOf<Double?>(null)
        private set

    /** The colours show in place of the drawing tools. */
    var palette by mutableStateOf(false)

    /** Asking whether to discard the edits. */
    var asking by mutableStateOf(false)

    /** The mark being drawn. */
    var live by mutableStateOf<Mark?>(null)
        private set

    /** The crop is being dragged: its thirds show. */
    var cropping by mutableStateOf(false)
        private set

    private var zoom by mutableStateOf(1.0)
    private var pan by mutableStateOf(Pt(0.0, 0.0))
    private var w by mutableStateOf(0.0)
    private var h by mutableStateOf(0.0)
    private var dp = 1.0

    val ready get() = w > 0 && h > 0

    /** The canvas is [w]×[h] pixels, [dp] of them a dp. */
    fun canvas(w: Double, h: Double, dp: Double) {
        this.w = w
        this.h = h
        this.dp = dp
    }

    val turned get() = turned(doc.turns, width, height)

    /** Whether there's a crop or a turn to reset. */
    val cropped get() = doc.turns != 0 || !turned.let { doc.crop.isFull(it.w, it.h) }

    /** The turned picture's pixels to the canvas's: all of it while cropping, else what's cropped, zoomed. */
    fun view(): Affine {
        val crops = tab == Tab.Crop
        val r = if (crops) turned.let { Area(0.0, 0.0, it.w, it.h) } else doc.crop
        val pad = (if (crops) 28 else 12) * dp
        val s = min((w - 2 * pad) / r.w, (h - 2 * pad) / r.h).coerceAtLeast(1e-6)
        val fit = Affine.scaled(s, w / 2 - s * (r.x + r.w / 2), h / 2 - s * (r.y + r.h / 2))
        if (crops) return fit
        return Affine.scaled(zoom, w / 2 + pan.x - zoom * w / 2, h / 2 + pan.y - zoom * h / 2) * fit
    }

    /** The original's pixels to the canvas's. */
    fun toScreen() = view() * turned.matrix

    /** The crop on the canvas. */
    fun screenCrop(): Area {
        val v = view()
        val a = v.at(Pt(doc.crop.x, doc.crop.y))
        val b = v.at(Pt(doc.crop.x + doc.crop.w, doc.crop.y + doc.crop.h))
        return Area(a.x, a.y, b.x - a.x, b.y - a.y)
    }

    /** X or Back: [close] at once without edits, else it asks. */
    fun leave(close: () -> Unit) {
        if (changed) asking = true else close()
    }

    private fun commit(next: PictureDoc, before: PictureDoc = doc) {
        // A second Reset, or the aspect it has already: nothing to undo.
        if (next == before) return
        past = past + before
        future = emptyList()
        doc = next
        onStep()
    }

    fun undo() {
        val last = past.lastOrNull() ?: return
        future = listOf(doc) + future
        past = past.dropLast(1)
        doc = last
        onStep()
    }

    fun redo() {
        val next = future.firstOrNull() ?: return
        past = past + doc
        future = future.drop(1)
        doc = next
        onStep()
    }

    fun crop() = show(Tab.Crop)

    fun draw(with: DrawTool = tool) {
        tool = with
        show(Tab.Draw)
    }

    private fun show(t: Tab) {
        palette = false
        // Another drawing tool keeps the place that's zoomed to.
        if (tab == t) return
        tab = t
        zoom = 1.0
        pan = Pt(0.0, 0.0)
    }

    fun paint(with: Int) {
        color = with
        palette = false
    }

    fun nextSize() {
        size = SIZES[(SIZES.indexOf(size) + 1) % SIZES.size]
    }

    fun rotate() {
        commit(doc.rotated(width, height))
        aspect = aspect?.let { 1 / it }
    }

    fun lock(r: Double?) {
        aspect = r
        if (r != null) commit(doc.copy(crop = doc.crop.withAspect(r)))
    }

    fun resetCrop() {
        aspect = null
        commit(doc.copy(turns = 0, crop = start.crop))
    }

    // The fingers, by pointer id, in the order they came.
    private val fingers = LinkedHashMap<Long, Pt>()

    private class Pinch(val apart: Double, val mid: Pt, val zoom: Double, val pan: Pt)

    private var pinch: Pinch? = null

    /** A pinch ended: the finger left does nothing until it lifts. */
    private var spent = false

    private class CropDrag(val grip: Grip, val from: Pt, val rect: Area, val before: PictureDoc)

    private var drag: CropDrag? = null

    private fun two(): Pair<Double, Pt> {
        val (a, b) = fingers.values.toList()
        return (b - a).length() to Pt((a.x + b.x) / 2, (a.y + b.y) / 2)
    }

    // @feature:attachments.edit-picture-pinch
    fun down(id: Long, p: Pt) {
        fingers[id] = p
        if (fingers.size == 2) {
            // The mark or the crop's drag that the first finger began was the start of a pinch.
            dropBegun()
            if (tab != Tab.Crop) two().let { (apart, mid) -> pinch = Pinch(apart.coerceAtLeast(1.0), mid, zoom, pan) } else spent = true
            return
        }
        if (fingers.size > 2 || spent) return
        when (tab) {
            Tab.Crop -> gripOf(screenCrop(), p, aspect != null, reach = 28 * dp)?.let {
                drag = CropDrag(it, p, doc.crop, doc)
                cropping = true
            }
            Tab.Draw -> toScreen().let { m ->
                live = Mark(tool, color, if (tool == DrawTool.Blur) blurSquare else size * dp / m.scale, listOf(m.inverse().at(p)))
            }
            null -> Unit
        }
    }

    fun move(id: Long, p: Pt) {
        if (id !in fingers) return
        fingers[id] = p
        val began = pinch
        val mark = live
        val d = drag
        if (began != null) {
            if (fingers.size == 2) {
                val (apart, mid) = two()
                zoomTo((began.zoom * apart / began.apart).coerceIn(1.0, MAX_ZOOM), began, mid)
            }
        } else if (mark != null) {
            val m = toScreen()
            val q = m.inverse().at(p)
            if (mark.tool != DrawTool.Pen) {
                live = Mark(mark.tool, mark.color, mark.size, listOf(mark.from, q))
            } else if ((q - mark.to).length() * m.scale >= 1.5 * dp) {
                live = Mark(mark.tool, mark.color, mark.size, mark.pts + q)
            }
        } else if (d != null) {
            val s = view().scale
            val by = Pt((p.x - d.from.x) / s, (p.y - d.from.y) / s)
            doc = doc.copy(crop = d.rect.dragged(d.grip, by, turned.w, turned.h, 48 * dp / s, aspect))
        }
    }

    /** Zoomed to [z], with the point that was under the pinch's middle when it [began] now under [to]. */
    private fun zoomTo(z: Double, began: Pinch, to: Pt) {
        val c = Pt(w / 2, h / 2)
        val px = (began.mid.x - c.x - began.pan.x) / began.zoom
        val py = (began.mid.y - c.y - began.pan.y) / began.zoom
        zoom = z
        // Never dragged out of sight: the picture's edge stops at the canvas's middle.
        val mx = w / 2 * z
        val my = h / 2 * z
        pan = if (z == 1.0) Pt(0.0, 0.0) else Pt((to.x - c.x - z * px).coerceIn(-mx, mx), (to.y - c.y - z * py).coerceIn(-my, my))
    }

    fun up(id: Long) {
        fingers.remove(id) ?: return
        if (pinch != null) {
            pinch = null
            spent = fingers.isNotEmpty()
            return
        }
        if (fingers.isEmpty()) spent = false
        val mark = live
        val d = drag
        if (mark != null) {
            live = null
            // Zoomed in, a blur may well be smaller than one of its squares.
            val by = mark.to - mark.from
            val tap = when (mark.tool) {
                DrawTool.Blur -> by.length() * toScreen().scale < 8 * dp
                // Off the picture, or so thin that nothing is covered: a slip.
                DrawTool.Black -> min(abs(by.x), abs(by.y)) * toScreen().scale < 4 * dp
                else -> false
            }
            if (!mark.tiny && !tap) commit(doc.copy(marks = doc.marks + mark))
        } else if (d != null) {
            drag = null
            cropping = false
            commit(doc, d.before)
        }
    }

    /** The touch was taken away (the screen turned, the app left): what a finger had begun goes. */
    fun cancelled() {
        fingers.clear()
        pinch = null
        spent = false
        dropBegun()
    }

    private fun dropBegun() {
        live = null
        drag?.let { doc = it.before }
        drag = null
        cropping = false
    }

    companion object {
        /** The web's colours (data, not the app's palette): red, orange, yellow, green, teal, blue, purple, pink, white, black. */
        val COLORS = listOf(
            0xFFEF4444, 0xFFF97316, 0xFFFACC15, 0xFF22C55E, 0xFF14B8A6,
            0xFF3B82F6, 0xFF8B5CF6, 0xFFEC4899, 0xFFFFFFFF, 0xFF111111,
        ).map { it.toInt() }

        /** The lines' widths on screen (dp). */
        val SIZES = listOf(3, 6, 12)

        private const val MAX_ZOOM = 8.0

        private fun black(a: Area) = Mark(DrawTool.Black, 0xFF000000.toInt(), 0.0, listOf(Pt(a.x, a.y), Pt(a.x + a.w, a.y + a.h)))
    }
}
