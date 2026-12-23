package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.systemGestureExclusion
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEvent
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.changedToDown
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.coerceAtLeast
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.pictures.DrawTool
import com.ensydo.nativeapp.pictures.EditTab
import com.ensydo.nativeapp.pictures.Mat
import com.ensydo.nativeapp.pictures.PictureSession
import com.ensydo.nativeapp.pictures.Pt
import com.ensydo.nativeapp.pictures.android
import com.ensydo.nativeapp.ui.lucide.Crop
import com.ensydo.nativeapp.ui.lucide.Grid3x3
import com.ensydo.nativeapp.ui.lucide.MoveUpRight
import com.ensydo.nativeapp.ui.lucide.Pencil
import com.ensydo.nativeapp.ui.lucide.Redo2
import com.ensydo.nativeapp.ui.lucide.RotateCcw
import com.ensydo.nativeapp.ui.lucide.Square
import com.ensydo.nativeapp.ui.lucide.Undo2
import com.ensydo.nativeapp.ui.lucide.X
import com.ensydo.nativeapp.ui.tokens.Radii
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.pow

// The web's ImageEditor: black and white whatever the theme, as the viewer is.
private val Ground = Color.Black
private val Ink = Color.White
private val Fill = Color.White.copy(alpha = 0.1f)

/** The crop's shapes, width / height; null: free. */
private val ASPECTS = listOf(R.string.editor_free to null, R.string.editor_square to 1.0, "4:3" to 4 / 3.0, "3:4" to 3 / 4.0, "16:9" to 16 / 9.0)

private val TOOLS = listOf(
    Triple(DrawTool.Pen, R.string.editor_pen, LucidePaths.Pencil),
    Triple(DrawTool.Arrow, R.string.editor_arrow, LucidePaths.MoveUpRight),
    Triple(DrawTool.Box, R.string.editor_box, LucidePaths.Square),
    Triple(DrawTool.Blur, R.string.editor_blur, LucidePaths.Grid3x3),
)

/** The names of [PictureSession.INKS], in its order. */
private val INK_NAMES = listOf(
    R.string.color_red, R.string.color_orange, R.string.color_yellow, R.string.color_green, R.string.color_teal,
    R.string.color_blue, R.string.color_purple, R.string.color_pink, R.string.editor_white, R.string.editor_black,
)

/**
 * The picture editor (the web's ImageEditor.svelte), drawn: Cancel, Undo, Redo and Save on top, the
 * picture, and below it Crop and Draw with the chosen one's options. What the fingers do is the
 * session's ([PictureSession]); [onDone] closes without saving, asked first when there are edits.
 */
// @feature:attachments.edit-picture
@Composable
internal fun PictureEditor(s: PictureSession, onSave: () -> Unit, onDone: () -> Unit) {
    val dark = remember { EnsydoColors(true) }
    val focus = remember { FocusRequester() }
    val title = stringResource(R.string.picture_edit)
    CompositionLocalProvider(LocalColors provides dark) {
        EnsydoMaterial(true) {
            Column(
                Modifier.fillMaxSize()
                    .background(Ground)
                    .onPreviewKeyEvent { e ->
                        if (e.type != KeyEventType.KeyDown || e.key != Key.Z || !e.isCtrlPressed) return@onPreviewKeyEvent false
                        if (e.isShiftPressed) s.redo() else s.undo()
                        true
                    }
                    .focusRequester(focus)
                    .focusable()
                    .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))
                    .semantics { paneTitle = title }
                    .testTag("picture-editor"),
            ) {
                TopBar(s, onSave) { if (s.changed) s.confirming = true else onDone() }
                EditorCanvas(s, Modifier.weight(1f).fillMaxWidth())
                // The ten colours side by side need a narrow phone's whole width.
                val colours = s.tab == EditTab.Draw && s.palette
                Row(
                    Modifier.fillMaxWidth().height(48.dp).padding(horizontal = if (colours) 4.dp else 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(if (colours) 0.dp else 4.dp),
                ) {
                    when {
                        colours -> Palette(s)
                        s.tab == EditTab.Crop -> CropOptions(s)
                        s.tab == EditTab.Draw -> DrawOptions(s)
                    }
                }
                val bottom = WindowInsets.safeDrawing.asPaddingValues().calculateBottomPadding().coerceAtLeast(12.dp)
                Row(Modifier.fillMaxWidth().padding(top = 4.dp, bottom = bottom), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally)) {
                    Tab(s.tab == EditTab.Crop, stringResource(R.string.editor_crop), LucidePaths.Crop, "picture-editor-crop") { s.choose(EditTab.Crop) }
                    Tab(s.tab == EditTab.Draw, stringResource(R.string.editor_draw), LucidePaths.Pencil, "picture-editor-draw") { s.choose(EditTab.Draw) }
                }
            }
            if (s.confirming) DiscardEditsDialog(onDiscard = onDone, onKeep = { s.confirming = false })
        }
    }
    LaunchedEffect(Unit) { focus.requestFocus() }
}

@Composable
private fun TopBar(s: PictureSession, onSave: () -> Unit, onCancel: () -> Unit) {
    Row(Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Round(LucidePaths.X, stringResource(R.string.action_cancel), "picture-editor-cancel", onClick = onCancel)
        Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterHorizontally)) {
            Round(LucidePaths.Undo2, stringResource(R.string.action_undo), "picture-editor-undo", enabled = s.canUndo, onClick = s::undo)
            Round(LucidePaths.Redo2, stringResource(R.string.editor_redo), "picture-editor-redo", enabled = s.canRedo, onClick = s::redo)
        }
        Pill(stringResource(R.string.action_save), on = true, tag = "picture-editor-save", height = 36.dp, pad = 16.dp, style = Type.rowSemibold, selectable = false, onClick = onSave)
    }
}

/** A bar's icon button: 40 round, a 48 high tap. */
@Composable
private fun Round(icon: List<String>, label: String, tag: String, enabled: Boolean = true, onClick: () -> Unit) {
    PressBox(
        onClick,
        Modifier.size(width = 40.dp, height = 48.dp).alpha(if (enabled) 1f else 0.3f)
            .semantics { contentDescription = label; if (!enabled) disabled() }.testTag(tag),
        shape = CircleShape,
        pressed = Fill,
        enabled = enabled,
    ) { Ico(icon, Ink) }
}

/** A tool or a small round button: [size] round in a tap of 40×48. */
@Composable
private fun Dot(label: String, tag: String, on: Boolean? = null, size: Dp = 32.dp, fill: Color = if (on == true) Ink else Fill, modifier: Modifier = Modifier, onClick: () -> Unit, content: @Composable () -> Unit) {
    Box(
        modifier.size(width = 40.dp, height = 48.dp).tap(onClick = onClick)
            .semantics { contentDescription = label; if (on != null) selected = on }.testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.size(size).background(fill, CircleShape), contentAlignment = Alignment.Center) { content() }
    }
}

/** A word on a pill, [on] white; its tap is 48 high. */
@Composable
private fun Pill(
    word: String,
    on: Boolean,
    tag: String,
    height: Dp = 24.dp,
    pad: Dp = 12.dp,
    style: androidx.compose.ui.text.TextStyle = Type.xs.copy(fontWeight = Type.bodyMedium.fontWeight),
    selectable: Boolean = true,
    onClick: () -> Unit,
) {
    Box(
        Modifier.height(48.dp).tap(onClick = onClick).semantics { if (selectable) selected = on }.testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        // Bigger letters grow it: nothing is cut off.
        Box(Modifier.heightIn(min = height).background(if (on) Ink else Fill, CircleShape).padding(horizontal = pad), contentAlignment = Alignment.Center) {
            Txt(word, style, if (on) Ground else Ink)
        }
    }
}

@Composable
private fun RowScope.CropOptions(s: PictureSession) {
    Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        ASPECTS.forEachIndexed { i, (label, r) ->
            val now = s.aspect
            val on = if (r == null || now == null) r == now else abs(r - now) < 1e-6
            Pill(if (label is Int) stringResource(label) else label.toString(), on, "picture-editor-aspect-$i") { s.lock(r) }
        }
    }
    if (!s.whole) Pill(stringResource(R.string.editor_reset), on = false, tag = "picture-editor-reset", selectable = false, onClick = s::resetCrop)
    Dot(stringResource(R.string.editor_rotate), "picture-editor-rotate", size = 36.dp, onClick = s::rotate) { Ico(LucidePaths.RotateCcw, Ink, 16.dp) }
}

@Composable
private fun RowScope.DrawOptions(s: PictureSession) {
    TOOLS.forEach { (tool, label, icon) ->
        val on = s.drawTool == tool
        Dot(stringResource(label), "picture-editor-tool-${tool.name}", on = on, onClick = { s.choose(tool) }) { Ico(icon, if (on) Ground else Ink, 16.dp) }
    }
    Spacer(Modifier.padding(horizontal = 4.dp).width(1.dp).height(24.dp).background(Ink.copy(alpha = 0.2f)))
    if (s.drawTool == DrawTool.Blur) {
        Txt(stringResource(R.string.editor_blur_hint), Type.xs, Ink.copy(alpha = 0.6f), Modifier.weight(1f), maxLines = 2)
        return
    }
    Dot(stringResource(R.string.editor_colour), "picture-editor-colour", fill = Color.Transparent, onClick = { s.palette = true }) { InkDot(s.color, 2.dp, Ink.copy(alpha = 0.6f)) }
    Dot(stringResource(R.string.editor_width), "picture-editor-width", onClick = s::nextWidth) { Box(Modifier.size((s.width + 2).dp).background(Ink, CircleShape)) }
}

@Composable
private fun RowScope.Palette(s: PictureSession) {
    PictureSession.INKS.zip(INK_NAMES).forEach { (ink, name) ->
        val on = s.color == ink
        val label = stringResource(name)
        Box(
            Modifier.weight(1f).fillMaxHeight().tap { s.pick(ink) }.semantics { contentDescription = label; selected = on }.testTag("picture-editor-ink-$name"),
            contentAlignment = Alignment.Center,
        ) { InkDot(ink, if (on) 2.dp else 1.dp, if (on) Ink else Ink.copy(alpha = 0.3f)) }
    }
}

/** A colour (24) with a ring around it, a gap of 2 between them. */
@Composable
private fun InkDot(ink: Int, ring: Dp, ringColor: Color) {
    Box(Modifier.requiredSize(28.dp + ring * 2).border(ring, ringColor, CircleShape), contentAlignment = Alignment.Center) {
        Box(Modifier.size(24.dp).background(Color(ink), CircleShape))
    }
}

@Composable
private fun Tab(on: Boolean, label: String, icon: List<String>, tag: String, onClick: () -> Unit) {
    val ink = if (on) Ink else Ink.copy(alpha = 0.7f)
    Column(
        Modifier.width(96.dp).background(if (on) Ink.copy(alpha = 0.15f) else Color.Transparent, RoundedCornerShape(Radii.radiusXl))
            .tap(role = Role.Tab, onClick = onClick).semantics { selected = on }.testTag(tag).padding(horizontal = 12.dp, vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Ico(icon, ink)
        Txt(label, Type.bar, ink)
    }
}

/** The picture with its marks (and the crop's frame), and the fingers on it. */
// @feature:attachments.edit-picture-pinch
@Composable
private fun EditorCanvas(s: PictureSession, modifier: Modifier) {
    val density = LocalDensity.current.density
    val label = stringResource(R.string.editor_canvas)
    val zoomIn = stringResource(R.string.viewer_zoom_in)
    val zoomOut = stringResource(R.string.viewer_zoom_out)
    Box(
        modifier.clipToBounds()
            .onSizeChanged { s.measured(it.width / density.toDouble(), it.height / density.toDouble()) }
            // A mark drawn from the screen's edge isn't Back.
            .systemGestureExclusion()
            .pointerInput(s, density) {
                awaitPointerEventScope {
                    try {
                        while (true) s.touched(awaitPointerEvent(), density)
                    } finally {
                        // The screen is gone under the fingers (turned, closed).
                        s.cancel()
                    }
                }
            }
            .semantics {
                contentDescription = label
                // Zoom without a pinch.
                if (s.tab != EditTab.Crop) {
                    customActions = listOf(
                        CustomAccessibilityAction(zoomIn) { s.zoomBy(2.0); true },
                        CustomAccessibilityAction(zoomOut) { s.zoomBy(0.5); true },
                    )
                }
            }
            .testTag("picture-editor-canvas")
            // Reads the session while drawing: a stroke redraws this and recomposes nothing.
            .drawBehind { drawPicture(s) },
    )
}

private fun PictureSession.touched(e: PointerEvent, density: Float) {
    fun at(o: Offset) = Pt(o.x / density.toDouble(), o.y / density.toDouble())
    if (e.type == PointerEventType.Scroll) {
        val c = e.changes.firstOrNull() ?: return
        zoomBy(WHEEL.pow(-c.scrollDelta.y.toDouble()), at(c.position))
        c.consume()
        return
    }
    // An up that comes consumed is the system's cancel (Back's gesture, a call).
    if (e.changes.any { !it.pressed && it.previousPressed && it.isConsumed }) return cancel()
    e.changes.forEach { c ->
        val id = c.id.value
        when {
            c.changedToDown() -> down(id, at(c.position))
            c.pressed -> {
                // The points between two frames too, so a quick line stays round.
                if (e.changes.size == 1) c.historical.forEach { move(id, at(it.position)) }
                if (c.position != c.previousPosition) move(id, at(c.position))
            }
            c.previousPressed -> up(id)
        }
        c.consume()
    }
}

private fun DrawScope.drawPicture(s: PictureSession) {
    val picture = s.picture ?: return
    val painter = s.painter ?: return
    val cropping = s.tab == EditTab.Crop
    val c = s.screenCrop()
    val crop = androidx.compose.ui.geometry.Rect(Offset(c.x.toFloat(), c.y.toFloat()), Size(c.w.toFloat(), c.h.toFloat()))
    val m = Mat.scale(density.toDouble()) * s.toScreen()
    drawIntoCanvas {
        val canvas = it.nativeCanvas
        canvas.save()
        if (!cropping) canvas.clipRect(crop.left * density, crop.top * density, crop.right * density, crop.bottom * density)
        picture.draw(canvas, m)
        painter.draw(canvas, s.doc.ops, s.live, m)
        canvas.restore()
    }
    if (cropping) scale(density, Offset.Zero) { cropFrame(crop, size / density, thirds = s.draggingCrop, edges = s.aspect == null) }
}

/** The crop's frame, in dp: what's cut off darkened, the [thirds] while it's pulled, marks on the corners and (free) the [edges]. */
private fun DrawScope.cropFrame(r: androidx.compose.ui.geometry.Rect, all: Size, thirds: Boolean, edges: Boolean) {
    val outside = Path().apply {
        fillType = PathFillType.EvenOdd
        addRect(androidx.compose.ui.geometry.Rect(Offset.Zero, all))
        addRect(r)
    }
    drawPath(outside, Color.Black.copy(alpha = 0.6f))
    drawRect(Ink.copy(alpha = 0.9f), r.topLeft + Offset(0.5f, 0.5f), Size(r.width - 1, r.height - 1), style = Stroke(1f))
    if (thirds) {
        for (f in listOf(1 / 3f, 2 / 3f)) {
            drawLine(Ink.copy(alpha = 0.4f), Offset(r.left + r.width * f, r.top), Offset(r.left + r.width * f, r.bottom), 1f)
            drawLine(Ink.copy(alpha = 0.4f), Offset(r.left, r.top + r.height * f), Offset(r.right, r.top + r.height * f), 1f)
        }
    }
    val long = min(20f, min(r.width / 3, r.height / 3))
    val marks = Path().apply {
        for ((x, dx) in listOf(r.left to 1, r.right to -1)) {
            for ((y, dy) in listOf(r.top to 1, r.bottom to -1)) {
                moveTo(x, y + dy * long)
                lineTo(x, y)
                lineTo(x + dx * long, y)
            }
        }
        if (edges) {
            for (y in listOf(r.top, r.bottom)) {
                moveTo(r.center.x - 10, y)
                lineTo(r.center.x + 10, y)
            }
            for (x in listOf(r.left, r.right)) {
                moveTo(x, r.center.y - 10)
                lineTo(x, r.center.y + 10)
            }
        }
    }
    drawPath(marks, Ink, style = Stroke(4f, cap = StrokeCap.Square))
}

/** "Discard your edits?" (styled like the app's other questions). */
@Composable
private fun DiscardEditsDialog(onDiscard: () -> Unit, onKeep: () -> Unit) {
    val c = LocalColors.current
    AlertDialog(
        onDismissRequest = onKeep,
        modifier = Modifier.testTag("picture-editor-discard-dialog"),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        titleContentColor = c.foreground,
        title = { Text(stringResource(R.string.editor_discard_title)) },
        dismissButton = {
            TextButton(onClick = onKeep, modifier = Modifier.testTag("picture-editor-keep")) { Text(stringResource(R.string.editor_keep), color = c.foreground) }
        },
        confirmButton = {
            TextButton(onClick = onDiscard, modifier = Modifier.testTag("picture-editor-discard")) { Text(stringResource(R.string.editor_discard), color = c.destructive) }
        },
    )
}

/** What one notch of a mouse's wheel zooms by. */
private const val WHEEL = 1.2
