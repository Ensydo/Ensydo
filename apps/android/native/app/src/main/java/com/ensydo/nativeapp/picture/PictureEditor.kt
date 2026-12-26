package com.ensydo.nativeapp.picture

import android.graphics.RectF
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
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
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.pointer.changedToDownIgnoreConsumed
import androidx.compose.ui.input.pointer.changedToUpIgnoreConsumed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.ui.EnsydoMaterial
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Crop
import com.ensydo.nativeapp.ui.lucide.Grid3x3
import com.ensydo.nativeapp.ui.lucide.MoveUpRight
import com.ensydo.nativeapp.ui.lucide.Pencil
import com.ensydo.nativeapp.ui.lucide.Redo2
import com.ensydo.nativeapp.ui.lucide.RotateCcw
import com.ensydo.nativeapp.ui.lucide.Square
import com.ensydo.nativeapp.ui.lucide.Undo2
import com.ensydo.nativeapp.ui.lucide.X

/** The controls' fill on the black, and a chosen tab's. */
private val Quiet = Color.White.copy(alpha = 0.12f)

private val ASPECTS: List<Pair<Any, Double?>> = listOf(
    R.string.editor_free to null,
    R.string.editor_square to 1.0,
    "4:3" to 4.0 / 3,
    "3:4" to 3.0 / 4,
    "16:9" to 16.0 / 9,
)

private val COLOR_NAMES = listOf(
    R.string.color_red, R.string.color_orange, R.string.color_yellow, R.string.color_green, R.string.color_teal,
    R.string.color_blue, R.string.color_purple, R.string.color_pink, R.string.editor_white, R.string.editor_black,
)

/**
 * The picture editor (the web's ImageEditor.svelte), full screen and black like the viewer: Crop
 * (with a turn) and Draw, each with its options over the tabs. [edit] has the edits; [paint]
 * draws them. [onSave] once Save is tapped; [onLeave] when the edits are discarded or there are none.
 * [paint] is null while its picture is read.
 * With a [hint] it only blacks parts out (Send feedback's screenshot): no tabs, the hint in their place, and [below] it.
 */
// @feature:attachments.edit-picture
@Composable
fun PictureEditor(edit: PictureEdit, paint: PicturePaint?, onLeave: () -> Unit, hint: String? = null, below: (@Composable () -> Unit)? = null, onSave: () -> Unit) {
    if (hint != null) LaunchedEffect(edit) { edit.draw(DrawTool.Black) }
    val dark = remember { EnsydoColors(true) }
    CompositionLocalProvider(LocalColors provides dark) {
        EnsydoMaterial(true) {
            Column(Modifier.fillMaxSize().background(Color.Black).windowInsetsPadding(WindowInsets.safeDrawing).testTag("picture-editor")) {
                Row(Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Round(LucidePaths.X, stringResource(R.string.action_cancel), "picture-close", 48.dp, Color.Transparent) { edit.leave(onLeave) }
                    Spacer(Modifier.weight(1f))
                    Round(LucidePaths.Undo2, stringResource(R.string.action_undo), "picture-undo", 48.dp, Color.Transparent, enabled = edit.canUndo, onClick = edit::undo)
                    Round(LucidePaths.Redo2, stringResource(R.string.editor_redo), "picture-redo", 48.dp, Color.Transparent, enabled = edit.canRedo, onClick = edit::redo)
                    Spacer(Modifier.weight(1f))
                    Pill(stringResource(if (hint == null) R.string.action_save else R.string.action_done), true, "picture-save", Modifier.padding(end = 8.dp), onClick = onSave)
                }
                if (paint != null) PictureCanvas(edit, paint, Modifier.weight(1f).fillMaxWidth()) else Spacer(Modifier.weight(1f))
                if (hint != null) {
                    Txt(hint, Type.body, Color.White.copy(alpha = 0.7f), Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 16.dp).testTag("picture-hint"), align = TextAlign.Center, maxLines = 4)
                    below?.invoke()
                } else Box(Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 12.dp), contentAlignment = Alignment.Center) {
                    when {
                        edit.tab == PictureEdit.Tab.Crop -> CropOptions(edit)
                        edit.tab == PictureEdit.Tab.Draw && edit.palette -> Palette(edit)
                        edit.tab == PictureEdit.Tab.Draw -> DrawOptions(edit)
                    }
                }
                if (hint == null) Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally)) {
                    TabButton(LucidePaths.Crop, stringResource(R.string.editor_crop), edit.tab == PictureEdit.Tab.Crop, "picture-crop", edit::crop)
                    TabButton(LucidePaths.Pencil, stringResource(R.string.editor_draw), edit.tab == PictureEdit.Tab.Draw, "picture-draw") { edit.draw() }
                }
            }
            if (edit.asking) DiscardDialog(onKeep = { edit.asking = false }) { edit.asking = false; onLeave() }
        }
    }
}

/** The picture with its marks, and the crop over it; the fingers go to [edit]. Everything it draws is read while drawing, so a stroke composes nothing. */
// @feature:attachments.edit-picture-pinch
@Composable
private fun PictureCanvas(edit: PictureEdit, paint: PicturePaint, modifier: Modifier) {
    val dp = LocalDensity.current.density.toDouble()
    val name = stringResource(R.string.editor_canvas)
    Box(
        modifier
            .clipToBounds()
            .onSizeChanged { edit.canvas(it.width.toDouble(), it.height.toDouble(), dp) }
            // The crop's side handles are near the edges: a drag there isn't the system's Back.
            .systemGestureExclusion()
            .pointerInput(edit) {
                awaitEachGesture {
                    try {
                        do {
                            val event = awaitPointerEvent()
                            for (c in event.changes) {
                                val at = Pt(c.position.x.toDouble(), c.position.y.toDouble())
                                when {
                                    c.changedToDownIgnoreConsumed() -> edit.down(c.id.value, at)
                                    // A touch the system took away (its Back swipe) ends as a lift that's consumed already.
                                    c.changedToUpIgnoreConsumed() -> if (c.isConsumed) edit.cancelled() else edit.up(c.id.value)
                                    c.pressed -> {
                                        c.historical.forEach { h -> edit.move(c.id.value, Pt(h.position.x.toDouble(), h.position.y.toDouble())) }
                                        edit.move(c.id.value, at)
                                    }
                                }
                                c.consume()
                            }
                        } while (event.changes.any { it.pressed })
                    } finally {
                        // (After the last finger's lift there's nothing left to cancel.)
                        edit.cancelled()
                    }
                }
            }
            .semantics { contentDescription = name }
            .testTag("picture-canvas")
            .drawBehind {
                if (!edit.ready) return@drawBehind
                val crops = edit.tab == PictureEdit.Tab.Crop
                val r = edit.screenCrop()
                drawIntoCanvas { canvas ->
                    val native = canvas.nativeCanvas
                    val saved = native.save()
                    if (!crops) native.clipRect(RectF(r.x.toFloat(), r.y.toFloat(), (r.x + r.w).toFloat(), (r.y + r.h).toFloat()))
                    paint.draw(native, edit.toScreen(), edit.doc.marks, edit.live)
                    native.restoreToCount(saved)
                }
                if (crops) cropFrame(r, thirds = edit.cropping, sides = edit.aspect == null)
            },
    )
}

/** The crop [r]: what's outside it dimmed, its frame, its handles (at the [sides] too when it's free) and its [thirds]. */
private fun DrawScope.cropFrame(r: Area, thirds: Boolean, sides: Boolean) {
    val l = r.x.toFloat()
    val t = r.y.toFloat()
    val w = r.w.toFloat()
    val h = r.h.toFloat()
    val shade = Color.Black.copy(alpha = 0.6f)
    drawRect(shade, Offset.Zero, Size(size.width, t.coerceAtLeast(0f)))
    drawRect(shade, Offset(0f, t + h), Size(size.width, (size.height - t - h).coerceAtLeast(0f)))
    drawRect(shade, Offset(0f, t), Size(l.coerceAtLeast(0f), h))
    drawRect(shade, Offset(l + w, t), Size((size.width - l - w).coerceAtLeast(0f), h))
    if (thirds) {
        for (i in 1..2) {
            drawLine(Color.White.copy(alpha = 0.4f), Offset(l + w * i / 3, t), Offset(l + w * i / 3, t + h), 1.dp.toPx())
            drawLine(Color.White.copy(alpha = 0.4f), Offset(l, t + h * i / 3), Offset(l + w, t + h * i / 3), 1.dp.toPx())
        }
    }
    drawRect(Color.White, Offset(l, t), Size(w, h), style = Stroke(1.5.dp.toPx()))
    val thick = 4.dp.toPx()
    val long = minOf(20.dp.toPx(), w / 3, h / 3)
    fun handle(from: Offset, to: Offset) = drawLine(Color.White, from, to, thick, StrokeCap.Round)
    for (x in listOf(l, l + w)) for (y in listOf(t, t + h)) {
        handle(Offset(x, y), Offset(if (x == l) x + long else x - long, y))
        handle(Offset(x, y), Offset(x, if (y == t) y + long else y - long))
    }
    if (sides) {
        for (y in listOf(t, t + h)) handle(Offset(l + w / 2 - long / 2, y), Offset(l + w / 2 + long / 2, y))
        for (x in listOf(l, l + w)) handle(Offset(x, t + h / 2 - long / 2), Offset(x, t + h / 2 + long / 2))
    }
}

@Composable
private fun CropOptions(edit: PictureEdit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            ASPECTS.forEach { (label, r) ->
                Pill(if (label is Int) stringResource(label) else label as String, edit.aspect == r, "picture-aspect-${r?.toString()?.take(4) ?: "free"}", choice = true) { edit.lock(r) }
            }
            if (edit.cropped) Pill(stringResource(R.string.editor_reset), false, "picture-reset", onClick = edit::resetCrop)
        }
        Round(LucidePaths.RotateCcw, stringResource(R.string.editor_rotate), "picture-rotate", 40.dp, Quiet, onClick = edit::rotate)
    }
}

@Composable
private fun DrawOptions(edit: PictureEdit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        listOf(
            Triple(DrawTool.Pen, R.string.editor_pen, LucidePaths.Pencil),
            Triple(DrawTool.Arrow, R.string.editor_arrow, LucidePaths.MoveUpRight),
            Triple(DrawTool.Box, R.string.editor_box, LucidePaths.Square),
            Triple(DrawTool.Blur, R.string.editor_blur, LucidePaths.Grid3x3),
        ).forEach { (tool, label, icon) ->
            Round(icon, stringResource(label), "picture-tool-${tool.name.lowercase()}", 40.dp, Quiet, on = edit.tool == tool, choice = true) { edit.draw(tool) }
        }
        if (edit.tool == DrawTool.Blur) {
            Txt(stringResource(R.string.editor_blur_hint), Type.meta, Color.White.copy(alpha = 0.7f), Modifier.weight(1f).padding(start = 8.dp), maxLines = 2)
        } else {
            Spacer(Modifier.weight(1f))
            val color = stringResource(COLOR_NAMES[PictureEdit.COLORS.indexOf(edit.color)])
            Swatch(edit.color, false, stringResource(R.string.editor_colour), "picture-colour", Modifier.size(40.dp).semantics { stateDescription = color }) { edit.palette = true }
            val width = stringResource(R.string.editor_width)
            PressBox(
                onClick = edit::nextSize,
                modifier = Modifier.size(40.dp).testTag("picture-width").semantics { contentDescription = width; stateDescription = "${edit.size}" },
                shape = CircleShape,
                fill = Quiet,
                pressed = Color.White.copy(alpha = 0.24f),
            ) { Box(Modifier.size((edit.size + 2).dp).background(Color.White, CircleShape)) }
        }
    }
}

@Composable
private fun Palette(edit: PictureEdit) {
    Row(Modifier.fillMaxWidth()) {
        PictureEdit.COLORS.forEachIndexed { i, color ->
            Swatch(color, edit.color == color, stringResource(COLOR_NAMES[i]), "picture-colour-$i", Modifier.weight(1f).height(48.dp)) { edit.paint(color) }
        }
    }
}

/** A colour's dot, ringed when it's the one ([on]). */
@Composable
private fun Swatch(color: Int, on: Boolean, label: String, tag: String, modifier: Modifier, onClick: () -> Unit) {
    PressBox(
        onClick = onClick,
        modifier = modifier.testTag(tag).semantics { contentDescription = label; selected = on },
        shape = CircleShape,
        pressed = Color.White.copy(alpha = 0.24f),
    ) {
        Box(
            Modifier.size(30.dp)
                .then(if (on) Modifier.border(2.dp, Color.White, CircleShape) else Modifier)
                .padding(4.dp)
                // Black on the black shows by its rim.
                .border(1.dp, Color.White.copy(alpha = 0.4f), CircleShape)
                .background(Color(color), CircleShape),
        )
    }
}

/** A round icon button; [on]: the chosen one, white. */
@Composable
private fun Round(icon: List<String>, label: String, tag: String, size: Dp, fill: Color, enabled: Boolean = true, on: Boolean = false, choice: Boolean = false, onClick: () -> Unit) {
    val ink = if (on) Color.Black else Color.White
    PressBox(
        onClick = onClick,
        modifier = Modifier.size(size).testTag(tag).semantics { contentDescription = label; if (choice) selected = on },
        shape = CircleShape,
        fill = if (on) Color.White else fill,
        pressed = if (on) Color.White.copy(alpha = 0.8f) else Color.White.copy(alpha = 0.24f),
        enabled = enabled,
    ) { Ico(icon, if (enabled) ink else ink.copy(alpha = 0.38f), 20.dp) }
}

/** A word in a pill; [on]: white. */
@Composable
private fun Pill(label: String, on: Boolean, tag: String, modifier: Modifier = Modifier, choice: Boolean = false, onClick: () -> Unit) {
    PressBox(
        onClick = onClick,
        modifier = modifier.heightIn(min = 36.dp).testTag(tag).semantics { if (choice) selected = on },
        shape = CircleShape,
        fill = if (on) Color.White else Quiet,
        pressed = if (on) Color.White.copy(alpha = 0.8f) else Color.White.copy(alpha = 0.24f),
    ) { Txt(label, Type.bodyMedium, if (on) Color.Black else Color.White, Modifier.padding(horizontal = 14.dp), align = TextAlign.Center) }
}

@Composable
private fun TabButton(icon: List<String>, label: String, on: Boolean, tag: String, onClick: () -> Unit) {
    PressBox(
        onClick = onClick,
        modifier = Modifier.heightIn(min = 48.dp).testTag(tag).semantics { selected = on },
        shape = CircleShape,
        fill = if (on) Quiet else Color.Transparent,
        pressed = Color.White.copy(alpha = 0.24f),
    ) {
        val ink = if (on) Color.White else Color.White.copy(alpha = 0.7f)
        Row(Modifier.padding(horizontal = 18.dp), verticalAlignment = Alignment.CenterVertically) {
            Ico(icon, ink, 20.dp)
            Spacer(Modifier.width(8.dp))
            Txt(label, Type.bodyMedium, ink)
        }
    }
}

/** "Discard your edits?" */
@Composable
private fun DiscardDialog(onKeep: () -> Unit, onDiscard: () -> Unit) {
    val c = LocalColors.current
    AlertDialog(
        onDismissRequest = onKeep,
        modifier = Modifier.testTag("picture-discard-dialog"),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        titleContentColor = c.foreground,
        title = { Text(stringResource(R.string.editor_discard_title)) },
        dismissButton = {
            TextButton(onClick = onKeep, modifier = Modifier.testTag("picture-keep")) { Text(stringResource(R.string.editor_keep), color = c.foreground) }
        },
        confirmButton = {
            TextButton(onClick = onDiscard, modifier = Modifier.testTag("picture-discard")) { Text(stringResource(R.string.editor_discard), color = c.destructive) }
        },
    )
}
