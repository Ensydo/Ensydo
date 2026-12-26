package com.ensydo.nativeapp.notes

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.selection.DisableSelection
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.FocusHome
import com.ensydo.nativeapp.ui.FocusRing
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.tokens.Radii
import com.ensydo.nativeapp.ui.tokens.Spacing
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/** The app's diagrams. Null: the app's own ([appDiagrams]); a test or a preview provides a drawer with a fake renderer. */
val LocalDiagrams = compositionLocalOf<DiagramDrawer?> { null }

/** The one drawer of the app, its WebView made when the first diagram needs it. */
private object AppDiagrams {
    @Volatile private var drawer: DiagramDrawer? = null

    fun get(context: android.content.Context, density: Float): DiagramDrawer =
        drawer ?: synchronized(this) { drawer ?: DiagramDrawer(WebViewDiagramRenderer(context), density.coerceAtMost(3f)).also { drawer = it } }
}

/** What a diagram's block shows: the box while it draws, its picture, or the reason it can't be drawn. */
internal sealed interface DiagramShown {
    data object Drawing : DiagramShown
    class Picture(val drawn: DiagramResult.Drawn) : DiagramShown
    class Error(val message: String) : DiagramShown
}

/**
 * A ```mermaid block's diagram, drawn once it is (nearly) in view and again a moment after its text
 * stops changing, in the app's theme (the web's `DiagramView`). While a new version draws, the last one stays.
 * Never on the main thread: [DiagramDrawer.draw] runs the renderer elsewhere, after the first frame; its answer
 * comes back to the main thread before it touches the block's state.
 */
@Composable
internal fun rememberDiagram(drawer: DiagramDrawer, source: String, theme: DiagramTheme, near: Boolean?): DiagramShown {
    var shown by remember { mutableStateOf(drawer.peek(source, theme)) }
    LaunchedEffect(drawer, source, theme, near) {
        // Out of view: the block lets go of its bitmap (the drawer's cache has it while it fits) and takes it back from there.
        if (near == false) { shown = null; return@LaunchedEffect }
        drawer.peek(source, theme)?.let { shown = it; return@LaunchedEffect }
        if (near == null) return@LaunchedEffect
        // Typing: the picture follows when it stops (the first time at once).
        if (shown != null) delay(TYPING_MS)
        // The drawing finishes on the drawer's thread: it is awaited on the main thread, so the state write and the
        // recomposition it starts happen there whatever dispatcher runs the effect (a test's is unconfined, AhwwSInz).
        shown = withContext(Dispatchers.Main.immediate) { drawer.draw(source, theme) }
    }
    return when (val r = shown) {
        null -> DiagramShown.Drawing
        is DiagramResult.Drawn -> DiagramShown.Picture(r)
        is DiagramResult.Failed -> DiagramShown.Error(r.message)
    }
}

private const val TYPING_MS = 250L

/**
 * A ```mermaid code block as its diagram, with a small Edit button that shows its code (the [code] slot:
 * the row's code block, which is the editing surface) with the diagram under it, and Done to go back. A diagram
 * that can't be drawn shows a short note and the code (the web's `DiagramView` and `diagram-node-view`).
 * An edit that moves the caret into the block ([opened], from a later [seq] than the block was first shown at:
 * Backspace or Enter next to it, a paste) shows its code too, so the field there can take the focus.
 * Without the button when it's only shown (not [editable]).
 */
// @feature:tasks.description-diagrams
@Composable
internal fun DiagramBlock(
    source: String,
    index: Int,
    path: List<Int>,
    opened: Boolean = false,
    seq: Int = 0,
    editable: Boolean = true,
    code: @Composable () -> Unit,
) {
    val c = LocalColors.current
    val context = LocalContext.current
    val density = LocalDensity.current.density
    val drawer = LocalDiagrams.current ?: remember(context) { AppDiagrams.get(context, density) }
    val theme = remember(c) { DiagramTheme.of(c) }
    // Keyed by the row's place in the note, not its index in the column.
    var editing by remember(path) { mutableStateOf(false) }
    val shownAt = remember(path) { seq }
    LaunchedEffect(opened, seq) { if (opened && seq != shownAt) editing = true }
    var near by remember(path) { mutableStateOf<Boolean?>(null) }
    val view = LocalView.current
    val margin = with(LocalDensity.current) { 200.dp.toPx() }
    val shown = rememberDiagram(drawer, source, theme, near)
    Column(
        Modifier
            .fillMaxWidth()
            .onGloballyPositioned {
                val window = view.rootView.height
                val b = it.boundsInWindow()
                val now = window <= 0 || (b.bottom > -margin && b.top < window + margin)
                if (near != now) near = now
            }
            .testTag("diagram-$index"),
    ) {
        if (editing) {
            code()
            Box(Modifier.padding(top = Spacing.spacing * 2)) { Picture(shown, source, drawer, index) }
            Box(Modifier.fillMaxWidth().padding(top = Spacing.spacing * 2), contentAlignment = Alignment.CenterEnd) {
                SmallButton(stringResource(R.string.diagram_done), "diagram-done-$index") { editing = false }
            }
        } else if (shown is DiagramShown.Error) {
            BasicText(
                stringResource(R.string.diagram_error),
                Modifier.padding(bottom = Spacing.spacing).announced().testTag("diagram-error-$index"),
                style = Type.xs.copy(color = c.mutedForeground),
            )
            code()
        } else {
            Box(Modifier.fillMaxWidth()) {
                Picture(shown, source, drawer, index)
                if (editable) {
                    SmallButton(
                        stringResource(R.string.diagram_edit),
                        "diagram-edit-$index",
                        Modifier.align(Alignment.TopEnd),
                        inset = Spacing.spacing * 2,
                        label = stringResource(R.string.diagram_edit_label),
                    ) { editing = true }
                }
            }
        }
    }
}

/** The diagram's picture, never larger than its own size, a tap showing it full size; the box of its last (or guessed) size while it draws. */
@Composable
private fun Picture(shown: DiagramShown, source: String, drawer: DiagramDrawer, index: Int) {
    val c = LocalColors.current
    when (shown) {
        is DiagramShown.Picture -> {
            var full by remember { mutableStateOf(false) }
            Image(
                shown.drawn.image,
                contentDescription = stringResource(R.string.diagram),
                modifier = Modifier
                    .widthIn(max = shown.drawn.widthDp.dp)
                    .fillMaxWidth()
                    .aspectRatio(shown.drawn.widthDp / shown.drawn.heightDp)
                    .tap(label = stringResource(R.string.diagram_full_size)) { full = true }
                    .testTag("diagram-picture-$index"),
                contentScale = ContentScale.Fit,
            )
            // (Another window: its texts are no part of a selection in the note.)
            if (full) DisableSelection { DiagramViewer(shown.drawn) { full = false } }
        }
        is DiagramShown.Error -> BasicText(
            stringResource(R.string.diagram_error),
            Modifier.announced().testTag("diagram-error-$index"),
            style = Type.xs.copy(color = c.mutedForeground),
        )
        DiagramShown.Drawing -> {
            val known = drawer.knownSize(source)
            // The place it will take, so nothing below it moves when it comes (the web's reserved height).
            val height = known?.second?.dp ?: (60 + source.lines().size * 26).coerceAtMost(420).dp
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(height)
                    .background(c.muted.copy(alpha = 0.6f), RoundedCornerShape(Radii.radiusMd))
                    .testTag("diagram-drawing-$index"),
            )
        }
    }
}

/**
 * A small bordered button in the diagram's corner (the web's `.diagram-edit`), [inset] from its end and top.
 * On the picture the finger's area is 48 dp all the same (the picture takes every tap that isn't on the
 * button), laid over the button so that it takes no room: a flat diagram's block stays as low as it is.
 */
@Composable
private fun SmallButton(text: String, tag: String, modifier: Modifier = Modifier, inset: Dp = 0.dp, label: String = text, onClick: () -> Unit) {
    val c = LocalColors.current
    val source = remember { MutableInteractionSource() }
    val least = if (inset > 0.dp) 48.dp else 0.dp
    Box(modifier) {
        BasicText(
            text,
            Modifier
                .clearAndSetSemantics {}
                .padding(top = inset, end = inset)
                .background(c.background, RoundedCornerShape(Radii.radiusSm))
                .border(1.dp, c.border, RoundedCornerShape(Radii.radiusSm))
                .indication(source, FocusRing)
                .padding(horizontal = Spacing.spacing * 2, vertical = Spacing.spacing * 1.5f),
            style = Type.xs.copy(color = c.mutedForeground),
        )
        Box(
            Modifier
                .matchParentSize()
                .layout { m, k ->
                    // (The button's own size; without bounds where only its natural size is asked for: none.)
                    val p = m.measure(Constraints.fixed(maxOf(k.minWidth, least.roundToPx()), maxOf(k.minHeight, least.roundToPx())))
                    layout(k.minWidth, k.minHeight) { p.place(k.minWidth - p.width, 0) }
                }
                .then(FocusHome)
                .clickable(interactionSource = source, indication = null, role = Role.Button, onClick = onClick)
                .semantics { contentDescription = label }
                .testTag(tag),
        )
    }
}
