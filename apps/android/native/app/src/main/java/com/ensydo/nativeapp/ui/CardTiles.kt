package com.ensydo.nativeapp.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ensydo.nativeapp.CardAttachment
import com.ensydo.nativeapp.Preview
import com.ensydo.nativeapp.PreviewSource
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.Upload
import com.ensydo.nativeapp.ui.lucide.Image
import com.ensydo.nativeapp.ui.lucide.Play
import com.ensydo.nativeapp.ui.lucide.X
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii

/** The cards' previews; none: tiles show their quiet placeholder only. */
val LocalPreviews = staticCompositionLocalOf<PreviewSource?> { null }

/** A tile's smallest width (the web's `minmax(6.5rem, 1fr)`) and the gap between tiles (`gap-1.5`). */
private val TILE_MIN = 104.dp
private val TILE_GAP = 6.dp

/** A comment's smaller tiles and pages (the web's `small`: `minmax(4.5rem, 1fr)`, `w-20`). */
private val TILE_MIN_SMALL = 72.dp
private val PAGE_WIDTH = 112.dp
private val PAGE_WIDTH_SMALL = 80.dp

/** How far off the screen a file's preview is already asked for (the web's `rootMargin`). */
private val NEAR = 200.dp

/** Whether [a] shows as a tile in the grid: pictures and videos (drawings keep their row here for now). */
internal fun isTile(a: CardAttachment) = a.group == "media" && a.kind != "drawing"

/** Whether [a] shows as a page card: PDFs, texts and office documents. */
internal fun isPage(a: CardAttachment) = a.group == "page"

/**
 * Pictures and videos as square tiles in a grid (AttachmentList.svelte's media grid), with the
 * pictures on their way from their own bytes ([coming]). As many columns as fit at [TILE_MIN]
 * ([small], a comment's: [TILE_MIN_SMALL]).
 */
// @feature:attachments.add
@Composable
internal fun MediaGrid(
    item: String,
    tiles: List<CardAttachment>,
    coming: List<Upload>,
    opening: Set<String>,
    onOpen: ((CardAttachment) -> Unit)?,
    onRemove: ((CardAttachment) -> Unit)?,
    small: Boolean = false,
) {
    val min = if (small) TILE_MIN_SMALL else TILE_MIN
    BoxWithConstraints(Modifier.fillMaxWidth().testTag("attachment-grid")) {
        val cols = ((maxWidth + TILE_GAP) / (min + TILE_GAP)).toInt().coerceAtLeast(1)
        // The attachments, then the pictures on their way.
        val cells: List<Any> = tiles + coming
        Column(verticalArrangement = Arrangement.spacedBy(TILE_GAP)) {
            cells.chunked(cols).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(TILE_GAP)) {
                    row.forEach { cell ->
                        Box(Modifier.weight(1f).aspectRatio(1f)) {
                            when (cell) {
                                is CardAttachment -> key(cell.id) { MediaTile(item, cell, cell.id in opening, onOpen, onRemove, small) }
                                is Upload -> key(cell.transfer) { ComingTile(cell) }
                            }
                        }
                    }
                    repeat(cols - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

/**
 * [a]'s preview: the one in memory at once (the first frame never waits), else asked for once
 * its place nears the screen ([nearScreen]) and swapped in when it's there.
 */
@Composable
internal fun rememberPreview(item: String, a: CardAttachment, near: Boolean, source: PreviewSource? = LocalPreviews.current): Preview? {
    val p by produceState(source?.known(a.id), source, a.id, near) {
        if (value == null && near && source != null) value = source.preview(item, a)
    }
    return p
}

/** Calls [onNear] once this comes within [NEAR] of the window (the web's IntersectionObserver). */
@Composable
internal fun Modifier.nearScreen(asked: Boolean, onNear: () -> Unit): Modifier {
    if (asked) return this
    val window = LocalWindowInfo.current.containerSize
    val margin = with(LocalDensity.current) { NEAR.toPx() }
    return onGloballyPositioned { c ->
        val at = c.positionInWindow()
        val size = c.size
        if (at.y < window.height + margin && at.y + size.height > -margin && at.x < window.width + margin && at.x + size.width > -margin) onNear()
    }
}

@Composable
private fun MediaTile(item: String, a: CardAttachment, opening: Boolean, onOpen: ((CardAttachment) -> Unit)?, onRemove: ((CardAttachment) -> Unit)?, small: Boolean) {
    val c = LocalColors.current
    var near by remember(a.id) { mutableStateOf(false) }
    val pv = rememberPreview(item, a, near)
    val open = stringResource(if (opening) R.string.attachment_opening else R.string.attachment_open, a.name)
    val shape = RoundedCornerShape(Radii.radiusControl)
    Box(Modifier.fillMaxSize().nearScreen(near) { near = true }.testTag("attachment")) {
        Box(
            Modifier
                .fillMaxSize()
                .clip(shape)
                .background(c.muted)
                .semantics { contentDescription = open }
                .then(if (onOpen != null) Modifier.tap { onOpen(a) }.testTag("attachment-open") else Modifier),
            contentAlignment = Alignment.Center,
        ) {
            val image = pv?.image
            if (image != null) {
                Image(image, null, Modifier.fillMaxSize().testTag("attachment-preview"), contentScale = ContentScale.Crop)
            } else if (a.kind == "image") {
                Ico(LucidePaths.Image, c.mutedForeground, 24.dp, modifier = Modifier.testTag("attachment-placeholder"))
            }
            if (a.kind == "video") {
                Box(Modifier.size(if (small) 28.dp else 36.dp).background(c.mediaScrim, CircleShape), contentAlignment = Alignment.Center) {
                    Ico(LucidePaths.Play, c.mediaInk, 16.dp, fillAlpha = 1f, modifier = Modifier.padding(start = 2.dp))
                }
                pv?.duration?.let { ms ->
                    Txt(
                        clock(ms.coerceAtMost(Int.MAX_VALUE.toLong()).toInt()),
                        Type.chipMedium.copy(fontFeatureSettings = "tnum"),
                        c.mediaInk,
                        Modifier.align(Alignment.BottomEnd).padding(4.dp).background(c.mediaScrim, RoundedCornerShape(Radii.radiusItem)).padding(horizontal = 4.dp).testTag("attachment-duration"),
                    )
                }
            }
            if (opening) {
                Box(Modifier.fillMaxSize().background(c.mediaScrim.copy(alpha = 0.3f)).testTag("attachment-opening"), contentAlignment = Alignment.Center) {
                    TileSpinner()
                }
            }
        }
        if (onRemove != null) RemoveDot(a.name, Modifier.align(Alignment.TopEnd)) { onRemove(a) }
    }
}

/** A picture on its way: its own bytes (hb4sVXgG), with how far it is along the bottom. */
// @feature:attachments.upload-progress
@Composable
private fun ComingTile(u: Upload) {
    val c = LocalColors.current
    val source = LocalPreviews.current
    val pv by produceState(source?.knownLocal(u.transfer), source, u.transfer) {
        if (value == null && source != null && u.source != null) value = source.local(u.transfer, u.source)
    }
    val fraction = if (u.total > 0) (u.sent.toFloat() / u.total).coerceIn(0f, 1f) else 0f
    val label = stringResource(R.string.attachment_uploading, u.name)
    Box(
        Modifier.fillMaxSize().clip(RoundedCornerShape(Radii.radiusControl)).background(c.muted).semantics { contentDescription = label }.testTag("attachment-uploading"),
        contentAlignment = Alignment.Center,
    ) {
        val image = pv?.image
        if (image != null) {
            Image(image, null, Modifier.fillMaxSize().testTag("attachment-local"), contentScale = ContentScale.Crop)
        } else {
            Ico(LucidePaths.Image, c.mutedForeground, 24.dp)
        }
        Box(
            Modifier.align(Alignment.BottomCenter).padding(6.dp).fillMaxWidth().height(4.dp)
                .background(c.background.copy(alpha = 0.8f), RoundedCornerShape(Radii.radiusSm)),
        ) {
            Box(Modifier.fillMaxWidth(fraction).fillMaxHeight().background(c.primary, RoundedCornerShape(Radii.radiusSm)))
        }
    }
}

/** A tile's ✕ (the web's `removeButton`: a small round button on the tile's corner, always there on touch). */
@Composable
internal fun RemoveDot(name: String, modifier: Modifier, onRemove: () -> Unit) {
    val c = LocalColors.current
    val remove = stringResource(R.string.attachment_remove_named, name)
    Box(
        // (What takes a finger is 48, into the corner: the dot stays where it was.)
        modifier.size(48.dp).semantics { contentDescription = remove }.tap(onClick = onRemove).testTag("attachment-remove"),
        contentAlignment = Alignment.TopEnd,
    ) {
        Box(Modifier.padding(4.dp).size(24.dp).background(c.background.copy(alpha = 0.9f), CircleShape), contentAlignment = Alignment.Center) {
            Ico(LucidePaths.X, c.foreground, 14.dp)
        }
    }
}

@Composable
private fun TileSpinner() {
    val c = LocalColors.current
    if (LocalMotion.current.reduced) {
        CircularProgressIndicator({ 0.25f }, Modifier.size(18.dp), color = c.mediaInk, trackColor = Color.Transparent, strokeWidth = 2.dp)
    } else {
        CircularProgressIndicator(Modifier.size(18.dp), color = c.mediaInk, trackColor = c.mediaScrim, strokeWidth = 2.dp)
    }
}

/**
 * Documents as page cards that scroll sideways (AttachmentList.svelte's `pages`): a PDF's first
 * page, a text's first lines, else a drawn page; its type in the corner, its name and its page
 * count (or size) below.
 */
// @feature:attachments.add
@Composable
internal fun PageStrip(item: String, pages: List<CardAttachment>, opening: Set<String>, onOpen: ((CardAttachment) -> Unit)?, onRemove: ((CardAttachment) -> Unit)?, small: Boolean = false) {
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).testTag("attachment-pages"),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        pages.forEach { a -> PageCard(item, a, a.id in opening, onOpen, onRemove, small) }
    }
}

@Composable
private fun PageCard(item: String, a: CardAttachment, opening: Boolean, onOpen: ((CardAttachment) -> Unit)?, onRemove: ((CardAttachment) -> Unit)?, small: Boolean) {
    val c = LocalColors.current
    var near by remember(a.id) { mutableStateOf(false) }
    val pv = rememberPreview(item, a, near)
    val open = stringResource(if (opening) R.string.attachment_opening else R.string.attachment_open, a.name)
    Box(Modifier.width(if (small) PAGE_WIDTH_SMALL else PAGE_WIDTH).nearScreen(near) { near = true }.testTag("attachment")) {
        Column(
            Modifier.fillMaxWidth().semantics { contentDescription = open }
                .then(if (onOpen != null) Modifier.tap { onOpen(a) }.testTag("attachment-open") else Modifier),
        ) {
            // No outline: the page lies on the card's muted fill, so a white page shows in the light too.
            Box(
                Modifier.fillMaxWidth().aspectRatio(3f / 4f).clip(RoundedCornerShape(Radii.radiusMd)).background(c.muted).padding(3.dp)
                    .clip(RoundedCornerShape(Radii.radiusSm)).background(c.paper),
            ) {
                PageFace(a, pv, small)
                if (opening) {
                    Box(Modifier.fillMaxSize().background(c.paper.copy(alpha = 0.6f)).testTag("attachment-opening"), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(Modifier.size(16.dp), color = c.paperTitle, strokeWidth = 2.dp)
                    }
                }
                Txt(
                    a.label,
                    Type.chipMedium.copy(fontWeight = FontWeights.fontSemibold).let { if (small) it.copy(fontSize = 7.sp, lineHeight = 10.sp) else it },
                    c.onAttachmentTint,
                    Modifier.align(Alignment.BottomEnd).background(c.attachmentTint(a.kind), RoundedCornerShape(topStart = Radii.radiusSm)).padding(horizontal = 4.dp),
                )
            }
            Txt(a.name, Type.xs, c.foreground, Modifier.padding(top = 4.dp))
            val under = pv?.pages?.let { pluralStringResource(R.plurals.attachment_pages, it, it) } ?: sizeText(a)
            under?.let { Txt(it, Type.micro, c.mutedForeground, Modifier.testTag("attachment-under")) }
        }
        if (onRemove != null) RemoveDot(a.name, Modifier.align(Alignment.TopEnd)) { onRemove(a) }
    }
}

/** A drawn page's lines (widths, of 1), the web's `LINES`. */
private val LINES = listOf(0.9f, 1f, 0.95f, 0.7f, 1f, 0.85f, 0.92f, 0.6f, 1f, 0.8f)

@Composable
private fun PageFace(a: CardAttachment, pv: Preview?, small: Boolean) {
    val c = LocalColors.current
    val image = pv?.image
    val lines = pv?.lines
    when {
        image != null -> Image(image, null, Modifier.fillMaxSize().testTag("attachment-preview"), contentScale = ContentScale.Crop, alignment = Alignment.TopCenter)
        lines != null -> Column(Modifier.fillMaxSize().padding(8.dp).testTag("attachment-lines")) {
            // The web's text-[7px] mono, text-[5px] in a comment (the sp match the web): a page's lines, as small as there.
            lines.forEach { l -> Txt(l.ifEmpty { " " }, Type.micro.copy(fontFamily = FontFamily.Monospace, fontSize = if (small) 5.sp else 7.sp, lineHeight = if (small) 6.sp else 8.sp), c.paperInk) }
        }
        a.kind == "sheet" -> Column(Modifier.fillMaxWidth().background(c.paperGrid).padding(1.dp), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            repeat(7) { r ->
                Row(horizontalArrangement = Arrangement.spacedBy(1.dp)) {
                    repeat(4) { Box(Modifier.weight(1f).height(7.dp).background(if (r == 0) c.paperHead else c.paper)) }
                }
            }
        }
        else -> Column(Modifier.fillMaxSize().padding(9.dp)) {
            // The drawn page's sizes (6/3 dp bars, 2 dp corners, 8/5 dp gaps) match the web's AttachmentList.svelte.
            Box(Modifier.fillMaxWidth(0.6f).height(6.dp).background(c.paperTitle, RoundedCornerShape(2.dp)))
            Spacer(Modifier.height(8.dp))
            LINES.forEach { w ->
                Box(Modifier.fillMaxWidth(w).height(3.dp).background(c.paperLine, RoundedCornerShape(2.dp)))
                Spacer(Modifier.height(5.dp))
            }
        }
    }
}
