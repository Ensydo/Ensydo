package com.ensydo.nativeapp.pictures

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import java.io.File
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/** The editor's two tabs. */
enum class EditTab { Crop, Draw }

/**
 * One picture being edited (the web's ImageEditor.svelte): its marks, crop and turns with their
 * undo, the tool in hand, and what the fingers do to them. The viewer holds it, not the screen, so
 * turning the phone keeps the edits. The screen is measured in dp; the marks in the picture's pixels.
 */
@Stable
class PictureSession(
    /** The task or comment the picture is on, and its attachment. */
    val item: String,
    val id: String,
    /** The opened file, the viewer's to delete. */
    val plain: String,
    val file: File,
    val name: String,
    val mime: String,
    /** [item] is a comment. */
    val comment: Boolean,
) {
    /** The account went meanwhile: nothing of it is saved any more. */
    @Volatile
    var gone = false

    /** The decoded picture; null until it's there. */
    var picture by mutableStateOf<Picture?>(null)
        private set
    var painter: MarkPainter? = null
        private set
    private var start = newDoc(1, 1)
    var doc by mutableStateOf(start)
        private set
    private var past by mutableStateOf(emptyList<Doc>())
    private var future by mutableStateOf(emptyList<Doc>())

    /** The tab in hand; null at first: the picture as it is, to look at and zoom. */
    var tab by mutableStateOf<EditTab?>(null)
        private set

    /** Draw remembers its tool. */
    var drawTool by mutableStateOf(DrawTool.Pen)
        private set
    var color by mutableStateOf(INKS.first())
        private set
    var width by mutableStateOf(WIDTHS[1])
        private set

    /** The crop's locked width / height; null: free. */
    var aspect by mutableStateOf<Double?>(null)
        private set

    /** The colours, shown in place of the draw options. */
    var palette by mutableStateOf(false)

    /** "Discard your edits?" is asked. */
    var confirming by mutableStateOf(false)

    private var viewW by mutableDoubleStateOf(0.0)
    private var viewH by mutableDoubleStateOf(0.0)
    private var zoom by mutableDoubleStateOf(1.0)
    private var pan by mutableStateOf(ORIGIN)

    /** The mark being drawn. */
    var live by mutableStateOf<Op?>(null)
        private set

    private class CropDrag(val grip: Grip, val from: Pt, val rect: Rect, val before: Doc)

    private var cropDrag by mutableStateOf<CropDrag?>(null)

    val draggingCrop: Boolean get() = cropDrag != null
    val canUndo: Boolean get() = past.isNotEmpty()
    val canRedo: Boolean get() = future.isNotEmpty()
    val changed: Boolean get() = picture != null && doc != start

    /** The crop is the whole picture, not turned: nothing to reset. */
    val whole: Boolean get() = doc.turns == 0 && turned().let { isFull(doc.crop, it.w, it.h) }

    /** [p] is decoded: editing starts. */
    fun loaded(p: Picture) = Snapshot.withMutableSnapshot {
        painter = MarkPainter(p)
        start = newDoc(p.width, p.height)
        doc = start
        picture = p
    }

    /** The canvas is [w]×[h] dp now. */
    fun measured(w: Double, h: Double) {
        viewW = w
        viewH = h
    }

    private fun turned(): Turned = picture.let { work(doc.turns, it?.width ?: 1, it?.height ?: 1) }

    /** The turned picture's pixels → the canvas (dp). */
    fun view(): Mat {
        val t = turned()
        val cropping = tab == EditTab.Crop
        val r = if (cropping) Rect(0.0, 0.0, t.w, t.h) else doc.crop
        val pad = if (cropping) 28 else 12
        // A window too small for its padding (a split screen being pulled): still a view that can be undone.
        val s = max(1e-6, min((viewW - 2 * pad) / r.w, (viewH - 2 * pad) / r.h))
        val fit = Mat(s, 0.0, 0.0, s, viewW / 2 - s * (r.x + r.w / 2), viewH / 2 - s * (r.y + r.h / 2))
        if (cropping) return fit
        return Mat(zoom, 0.0, 0.0, zoom, viewW / 2 + pan.x - zoom * viewW / 2, viewH / 2 + pan.y - zoom * viewH / 2) * fit
    }

    /** The original's pixels → the canvas (dp). */
    fun toScreen(): Mat = view() * turned().r

    /** The crop on the canvas (dp). */
    fun screenCrop(): Rect {
        val v = view()
        val c = doc.crop
        val a = v(Pt(c.x, c.y))
        val b = v(Pt(c.x + c.w, c.y + c.h))
        return Rect(a.x, a.y, b.x - a.x, b.y - a.y)
    }

    private fun commit(next: Doc, before: Doc = doc) {
        past = past + before
        future = emptyList()
        doc = next
    }

    fun undo() {
        if (busy || past.isEmpty()) return
        future = listOf(doc) + future
        doc = past.last()
        past = past.dropLast(1)
    }

    fun redo() {
        if (busy || future.isEmpty()) return
        past = past + doc
        doc = future.first()
        future = future.drop(1)
    }

    /** A finger is drawing or dragging: a second one's tap on a button waits its turn. */
    private val busy: Boolean get() = live != null || cropDrag != null

    fun choose(t: EditTab) {
        tab = t
        palette = false
        zoom = 1.0
        pan = ORIGIN
    }

    fun choose(t: DrawTool) {
        drawTool = t
        choose(EditTab.Draw)
    }

    fun pick(ink: Int) {
        color = ink
        palette = false
    }

    fun nextWidth() {
        width = WIDTHS[(WIDTHS.indexOf(width) + 1) % WIDTHS.size]
    }

    fun rotate() {
        val p = picture ?: return
        if (busy) return
        commit(rotated(doc, p.width, p.height))
        aspect = aspect?.let { 1 / it }
    }

    fun lock(r: Double?) {
        if (picture == null || busy) return
        aspect = r
        if (r != null) commit(doc.copy(crop = withAspect(doc.crop, r)))
    }

    fun resetCrop() {
        if (busy) return
        aspect = null
        commit(doc.copy(turns = 0, crop = start.crop))
    }

    // The fingers: one draws (or moves the crop), two pinch and pan.
    private val fingers = LinkedHashMap<Long, Pt>()

    private class Pinch(val dist: Double, val mid: Pt, val zoom: Double, val pan: Pt)

    private var pinch: Pinch? = null

    /** A pinch ended: the finger left does nothing until it lifts. */
    private var spent = false

    private fun two(): Pair<Double, Pt> {
        val (a, b) = fingers.values.toList()
        return max(1.0, hypot(b.x - a.x, b.y - a.y)) to Pt((a.x + b.x) / 2, (a.y + b.y) / 2)
    }

    /** Zoomed to [z] with the point that was under [from] (at [z0], [pan0]) under [to]. */
    private fun zoomTo(z: Double, from: Pt, to: Pt, z0: Double, pan0: Pt) {
        val cx = viewW / 2
        val cy = viewH / 2
        val px = (from.x - cx - pan0.x) / z0 + cx
        val py = (from.y - cy - pan0.y) / z0 + cy
        zoom = z
        pan = if (z == 1.0) ORIGIN else Pt(to.x - cx - z * (px - cx), to.y - cy - z * (py - cy))
    }

    // @feature:attachments.edit-picture-pinch
    /** Zoomed by [factor] at [at] (the wheel, TalkBack's action): 1× to 8×; not in Crop, which shows the whole picture. */
    fun zoomBy(factor: Double, at: Pt = Pt(viewW / 2, viewH / 2)) {
        if (tab == EditTab.Crop || busy) return
        zoomTo((zoom * factor).coerceIn(1.0, MAX_ZOOM), at, at, zoom, pan)
    }

    fun down(finger: Long, p: Pt) {
        if (picture == null) return
        fingers[finger] = p
        if (fingers.size == 2) {
            letGo()
            if (tab != EditTab.Crop) {
                val (dist, mid) = two()
                pinch = Pinch(dist, mid, zoom, pan)
            }
            return
        }
        if (fingers.size > 1 || spent) return
        when (tab) {
            EditTab.Crop -> grip(screenCrop(), p, aspect != null)?.let { cropDrag = CropDrag(it, p, doc.crop, doc) }
            EditTab.Draw -> {
                val m = toScreen()
                live = Op(drawTool, color, (if (drawTool == DrawTool.Blur) BLUR else width) / m.scale, listOf(m.inverse()(p)))
            }
            null -> Unit
        }
    }

    fun move(finger: Long, p: Pt) {
        if (finger !in fingers) return
        fingers[finger] = p
        val k = pinch
        if (k != null) {
            if (fingers.size != 2) return
            val (dist, mid) = two()
            zoomTo((k.zoom * dist / k.dist).coerceIn(1.0, MAX_ZOOM), k.mid, mid, k.zoom, k.pan)
            return
        }
        val op = live
        val drag = cropDrag
        if (op != null) {
            val m = toScreen()
            val q = m.inverse()(p)
            if (op.tool != DrawTool.Pen) {
                live = op.copy(pts = listOf(op.from, q))
            } else if (hypot(q.x - op.to.x, q.y - op.to.y) * m.scale >= PEN_STEP) {
                live = op.copy(pts = op.pts + q)
            }
        } else if (drag != null) {
            val s = view().scale
            val t = turned()
            // A picture narrower than the least crop on screen: its own side is the least.
            val least = min(LEAST_CROP / s, min(drag.rect.w, drag.rect.h))
            val by = Pt((p.x - drag.from.x) / s, (p.y - drag.from.y) / s)
            doc = doc.copy(crop = dragged(drag.rect, drag.grip, by, t.w, t.h, least, aspect))
        }
    }

    fun up(finger: Long) {
        if (fingers.remove(finger) == null) return
        if (pinch != null) {
            pinch = null
            spent = fingers.isNotEmpty()
            return
        }
        if (fingers.isEmpty()) spent = false
        val op = live
        val drag = cropDrag
        live = null
        cropDrag = null
        if (op != null) {
            if (!tiny(op)) commit(doc.copy(ops = doc.ops + op))
        } else if (drag != null && doc != drag.before) {
            commit(doc, drag.before)
        }
    }

    /** The system took the fingers (Back from the screen's edge, a call): what they were at never was. */
    fun cancel() {
        fingers.clear()
        pinch = null
        spent = false
        letGo()
    }

    /** Drops the mark being drawn; a crop being dragged goes back. */
    private fun letGo() {
        live = null
        cropDrag?.let { doc = it.before }
        cropDrag = null
    }

    /** Its name is content. */
    override fun toString() = "PictureSession"

    companion object {
        private val ORIGIN = Pt(0.0, 0.0)

        /** The marks' colours: the web editor's own fixed ones (data, not the theme's), in its order. */
        val INKS = listOf("#ef4444", "#f97316", "#facc15", "#22c55e", "#14b8a6", "#3b82f6", "#8b5cf6", "#ec4899", "#ffffff", "#111111")
            .map { (0xFF000000 or it.drop(1).toLong(16)).toInt() }

        /** Line widths on screen (dp) when drawn. */
        val WIDTHS = listOf(3.0, 6.0, 12.0)

        /** Blur's squares: like the middle width. */
        private const val BLUR = 10.0
        private const val MAX_ZOOM = 8.0

        /** How far a pen's point is from the last at least (dp). */
        private const val PEN_STEP = 1.5

        /** A crop's side on screen at least (dp). */
        private const val LEAST_CROP = 48.0
    }
}
