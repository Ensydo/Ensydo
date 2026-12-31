package com.ensydo.nativeapp.ui

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.graphics.pdf.PdfRenderer
import android.media.ExifInterface
import android.net.Uri
import android.os.ParcelFileDescriptor
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.input.pointer.util.addPointerInputChange
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.Popup
import androidx.core.content.FileProvider
import com.ensydo.nativeapp.AttachmentViewer
import com.ensydo.nativeapp.Edited
import com.ensydo.nativeapp.Hand
import com.ensydo.nativeapp.HandOff
import com.ensydo.nativeapp.Notice
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.Viewing
import com.ensydo.nativeapp.core.Downloads
import com.ensydo.nativeapp.drawing.DrawingEditor
import com.ensydo.nativeapp.picture.PictureEditor
import com.ensydo.nativeapp.ui.tokens.Radii
import com.ensydo.nativeapp.ui.lucide.Download
import com.ensydo.nativeapp.ui.lucide.Pencil
import com.ensydo.nativeapp.ui.lucide.Share2
import com.ensydo.nativeapp.ui.lucide.Trash2
import com.ensydo.nativeapp.ui.lucide.X
import com.ensydo.nativeapp.ui.lucide.ZoomIn
import com.ensydo.nativeapp.ui.lucide.ZoomOut
import java.io.File
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.sqrt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/** The viewer's backdrop: a photo's, black whatever the theme (the web's viewer). */
private val Backdrop = Color.Black

/**
 * The attachments' viewer on screen (the web's viewers): the file the [viewer] shows (a picture,
 * a PDF, a video, a recording, a text, or another file's page), full screen over everything (a
 * dialog, so over the card's sheet too), with Share and Download; and the files it hands to other apps or keeps in Downloads, started here, where the
 * activity is. A file no app can show is kept in Downloads (the web downloads it); [onNoApp] says
 * so on the card when even that fails.
 */
// @feature:attachments.viewer
// @feature:attachments.download-share
@Composable
fun AttachmentViewerHost(viewer: AttachmentViewer, onNoApp: (item: String) -> Unit, onRemove: ((item: String, id: String) -> Unit)? = null, onEdited: ((Edited) -> Unit)? = null, onLeaveDrawing: (Viewing.Drawing) -> Unit = {}) {
    val context = LocalContext.current
    // The saves run on the viewer's scope, past this activity: they copy with the application's context.
    val app = context.applicationContext
    val notices = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    // Before Android 10 the system's "Save as" asks where; the save waiting for it is the viewer's (it outlives a rotation).
    val saveAs = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
        val h = viewer.answered() ?: return@rememberLauncherForActivityResult
        if (uri == null) viewer.saveEnded(h, null, picked = true, cancelled = true) else viewer.saving(h, picked = true) { uri.takeIf { Downloads.copyTo(app, h.file, it) } }
    }
    LaunchedEffect(viewer) {
        viewer.handOffs.collect { h ->
            when (h.hand) {
                Hand.View -> if (handOff(context, h)) viewer.handedOff(h) else viewer.unhandled(h)
                Hand.Share -> if (share(context, h)) viewer.handedOff(h) else viewer.unhandled(h)
                Hand.Save -> when {
                    Downloads.direct -> viewer.saving(h, picked = false) { Downloads.save(app, h.file, h.name, h.mime) }
                    viewer.askWhere(h) -> try {
                        saveAs.launch(h.name.ifEmpty { h.file.name })
                    } catch (e: ActivityNotFoundException) {
                        viewer.answered()?.let { viewer.saveEnded(it, null, picked = true) }
                    }
                }
            }
        }
    }
    LaunchedEffect(viewer) {
        viewer.notices.collect { n ->
            val text = when (n) {
                is Notice.Saved -> context.getString(if (n.picked) R.string.attachment_saved else R.string.attachment_downloaded, n.name)
                is Notice.SaveFailed -> if (n.fallback) null.also { onNoApp(n.item) } else context.getString(R.string.attachment_save_failed, n.name)
                is Notice.ShareFailed -> context.getString(R.string.attachment_share_failed, n.name)
                Notice.DrawingNotSaved -> context.getString(R.string.drawing_not_saved)
                Notice.CantEdit -> context.getString(R.string.picture_cant_edit)
                Notice.NoApp -> context.getString(R.string.attachment_no_app)
            } ?: return@collect
            val opens = (n as? Notice.Saved)?.takeIf { !it.picked }
            scope.launch {
                notices.currentSnackbarData?.dismiss()
                val r = notices.showSnackbar(text, opens?.let { context.getString(R.string.attachment_downloaded_open) }, duration = SnackbarDuration.Short)
                if (r == SnackbarResult.ActionPerformed && opens != null) viewSaved(context, opens.uri, opens.mime)
            }
        }
    }
    val shown by viewer.shown.collectAsState()
    val editing by viewer.editing.collectAsState()
    val screen = LocalWindowInfo.current.containerSize
    shown?.let { v ->
        // @feature:attachments.edit-picture
        val editor = editing?.takeIf { it.of === v }
        OwnWindow()
        Dialog(
            // Back leaves the editor first, asking when there are edits.
            onDismissRequest = {
                when {
                    editor != null -> editor.edit.leave(viewer::leaveEditor)
                    v is Viewing.Drawing -> onLeaveDrawing(v)
                    else -> viewer.close()
                }
            },
            properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
        ) {
            // @feature:attachments.remove
            // Remove closes the viewer (its file discarded) and removes it, with the card's Undo.
            val remove = onRemove?.takeIf { viewer.removable(v.id) }?.let { r -> { viewer.forget(v.id); r(v.item, v.id) } }
            val edit = if (onEdited != null && v is Viewing.Image && viewer.editable(v)) ({ viewer.edit(v, screen.width, screen.height) }) else null
            val actions = ViewerActions(onShare = { viewer.share(v) }, onDownload = { viewer.save(v) }, onRemove = remove, onEdit = edit)
            Box(Modifier.fillMaxSize()) {
                if (editor != null) {
                    PictureEditor(editor.edit, editor.paint, onLeave = viewer::leaveEditor) { viewer.saveEdits()?.let { onEdited?.invoke(it) } }
                } else when (v) {
                    is Viewing.Image -> key(v.plain) {
                        ImageViewer(v, viewer::close, actions, if (viewer.pages(v.id)) { step -> viewer.page(v, step) } else null) { viewer.cannotShow(v) }
                    }
                    is Viewing.Pdf -> PdfViewer(v, viewer.work, viewer::close, actions) { viewer.cannotShow(v) }
                    is Viewing.Media -> key(v.plain) { MediaViewer(v, viewer.work, viewer::close, actions) { viewer.cannotShow(v) } }
                    is Viewing.Text -> TextViewer(v, viewer::close, actions) { viewer.cannotShow(v) }
                    // @feature:attachments.drawing
                    is Viewing.Drawing -> key(v.plain) { DrawingEditor(v, actions, onLeave = { onLeaveDrawing(v) }) { viewer.cannotShow(v) } }
                    is Viewing.Other -> OtherFileViewer(v.name, viewer::close, actions) { viewer.openWith(v) }
                }
                // The notices over the viewer: in its window, which is over the activity's.
                Notices(notices, Modifier.align(Alignment.BottomCenter))
            }
        }
    }
    // Without the viewer: over the screen and the card (both in the activity's window).
    if (shown == null && notices.currentSnackbarData != null) {
        Popup(alignment = Alignment.BottomCenter) { Notices(notices, Modifier) }
    }
}

/** The saves' and shares' notices: stock Material 3 snackbars. */
@Composable
private fun Notices(host: SnackbarHostState, modifier: Modifier) {
    SnackbarHost(host, modifier.navigationBarsPadding().padding(16.dp).testTag("attachment-notice")) { data ->
        Snackbar(
            action = data.visuals.actionLabel?.let { label -> { ToastButton(data::performAction) { Text(label) } } },
        ) { Text(data.visuals.message) }
    }
}

/** The viewer's actions on its file. */
@Immutable
internal class ViewerActions(val onShare: () -> Unit, val onDownload: () -> Unit, val onRemove: (() -> Unit)? = null, val onEdit: (() -> Unit)? = null)

/** Hands [h] to another app (`ACTION_VIEW`, a read grant on its `content:` URI, the system's chooser); false when none takes it. */
private suspend fun handOff(context: Context, h: HandOff): Boolean {
    val view = Intent(Intent.ACTION_VIEW)
        .setDataAndType(contentUri(context, h), h.mime)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    val any = withContext(Dispatchers.IO) { context.packageManager.queryIntentActivities(view, PackageManager.MATCH_DEFAULT_ONLY).isNotEmpty() }
    if (!any) return false
    return try {
        context.startActivity(Intent.createChooser(view, null).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
        true
    } catch (e: ActivityNotFoundException) {
        false
    }
}

/** Sends [h] on (`ACTION_SEND` with the file as its stream, the system's share sheet); false when that couldn't start. */
private fun share(context: Context, h: HandOff): Boolean {
    val uri = contentUri(context, h)
    val send = Intent(Intent.ACTION_SEND)
        .setType(h.mime)
        .putExtra(Intent.EXTRA_STREAM, uri)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    // The share sheet's preview and the grant to whoever is picked go by the clip.
    send.clipData = ClipData.newRawUri(h.name, uri)
    return try {
        context.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
        true
    } catch (e: ActivityNotFoundException) {
        false
    }
}

/** Opens a file kept in Downloads (the notice's Open); nothing when no app can. */
private fun viewSaved(context: Context, uri: Uri, mime: String) {
    val view = Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    try {
        context.startActivity(Intent.createChooser(view, null).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
    } catch (e: ActivityNotFoundException) {
        // Nothing opens it: it's in Downloads all the same.
    }
}

/** [h]'s file as a `content:` URI of the app's FileProvider, named as the attachment. */
private fun contentUri(context: Context, h: HandOff): Uri =
    FileProvider.getUriForFile(context, "${context.packageName}.files", h.file, h.name.ifEmpty { h.file.name })

/** A picture, decoded off the main thread at the screen's size; pinch, drag and double-tap zoom. */
@Composable
private fun ImageViewer(v: Viewing.Image, onClose: () -> Unit, actions: ViewerActions, onPage: ((Int) -> Unit)?, onCannotShow: () -> Unit) {
    val screen = LocalWindowInfo.current.containerSize
    val image by produceState<Loaded<ImageBitmap>>(Loaded.Loading, v.file) {
        value = withContext(Dispatchers.IO) { runCatching { decodeImage(v.file, screen)?.asImageBitmap() }.getOrNull() }?.let { Loaded.Ok(it) } ?: Loaded.Failed
    }
    // A type this device can't draw (SVG; AVIF before Android 12) or too big: another app may.
    LaunchedEffect(image) { if (image == Loaded.Failed) onCannotShow() }
    ImageViewerContent(v.name, image, onClose, actions, onPage)
}

/** What a viewer has loaded. */
internal sealed interface Loaded<out T> {
    data object Loading : Loaded<Nothing>
    data object Failed : Loaded<Nothing>
    class Ok<T>(val value: T) : Loaded<T>
}

/** The picture viewer, drawn: its bar and the picture (or why there's none). */
@Composable
internal fun ImageViewerContent(name: String, image: Loaded<ImageBitmap>, onClose: () -> Unit, actions: ViewerActions? = null, onPage: ((Int) -> Unit)? = null) {
    val swipe = rememberViewerSwipe()
    ViewerFrame(name, onClose, actions, swipe, fades = true) {
        when (image) {
            // @feature:attachments.viewer-swipe-close
            is Loaded.Ok -> Image(
                image.value,
                contentDescription = name,
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxSize().zoomable(swipe, onClose, onPage).testTag("viewer-image"),
            )
            Loaded.Failed -> LoadFailed()
            Loaded.Loading -> Unit
        }
    }
}

/** A PDF's pages, each rendered off the main thread at the screen's width as it scrolls in. */
@Composable
private fun PdfViewer(v: Viewing.Pdf, work: CoroutineScope, onClose: () -> Unit, actions: ViewerActions, onCannotShow: () -> Unit) {
    val doc = remember(v.file) { PdfPages(v.file, work) }
    DisposableEffect(doc) { onDispose { doc.close() } }
    val count by produceState<Loaded<Int>>(Loaded.Loading, doc) {
        value = doc.count()?.let { Loaded.Ok(it) } ?: Loaded.Failed
    }
    // One the platform's renderer can't open (encrypted, broken): another app may.
    LaunchedEffect(count) { if (count == Loaded.Failed) onCannotShow() }
    PdfViewerContent(v.name, count, onClose, actions) { i, width -> PdfPage(doc, i, width) }
}

/**
 * The PDF viewer, drawn: its bar (with the page in view) and the pages ([page] draws one at a
 * width), or why there are none. Two fingers pinch it wider (1× to 5×), then it scrolls sideways too.
 */
@Composable
internal fun PdfViewerContent(name: String, count: Loaded<Int>, onClose: () -> Unit, actions: ViewerActions? = null, page: @Composable (index: Int, width: Int) -> Unit) {
    val swipe = rememberViewerSwipe()
    val list = rememberLazyListState()
    // The page in the middle of the screen; scrolled to the end, the last.
    val at by remember {
        derivedStateOf {
            val info = list.layoutInfo
            if (list.canScrollBackward && !list.canScrollForward) {
                info.totalItemsCount
            } else {
                val middle = (info.viewportStartOffset + info.viewportEndOffset) / 2
                (info.visibleItemsInfo.firstOrNull { it.offset + it.size > middle }?.index ?: 0) + 1
            }
        }
    }
    val note = (count as? Loaded.Ok)?.let { stringResource(R.string.viewer_page, at, it.value) }
    ViewerFrame(name, onClose, actions, swipe, fades = false, note = note) {
        when (val n = count) {
            is Loaded.Ok -> BoxWithConstraints(Modifier.fillMaxSize()) {
                val width = constraints.maxWidth
                val height = constraints.maxHeight
                val insets = WindowInsets.safeDrawing.asPaddingValues()
                val across = rememberScrollState()
                val context = LocalContext.current
                var zoom by remember { mutableFloatStateOf(1f) }
                // Drawn again once the fingers are off, at most twice the screen's width (a page's bitmap is big).
                var drawn by remember { mutableFloatStateOf(1f) }
                // Zooms by [factor], what's at [centroid] staying there.
                fun zoomBy(factor: Float, centroid: Offset) {
                    val to = (zoom * factor).coerceIn(1f, MAX_ZOOM)
                    val by = to / zoom - 1
                    zoom = to
                    list.dispatchRawDelta((list.firstVisibleItemScrollOffset + centroid.y) * by)
                    across.dispatchRawDelta((across.value + centroid.x) * by)
                }
                Box(
                    Modifier.fillMaxSize()
                        .pinch(::zoomBy) { drawn = zoom.coerceAtMost(PDF_SHARP) }
                        .horizontalScroll(across)
                        .testTag("viewer-pdf-zoom"),
                ) {
                    // @feature:attachments.viewer-swipe-close
                    LazyColumn(
                        Modifier.width(with(LocalDensity.current) { (width * zoom).toDp() }).fillMaxHeight()
                            .scrollKeys(list).pdfSwipe(swipe, list, onClose).closeAction(stringResource(R.string.viewer_close), onClose).testTag("viewer-pdf"),
                        state = list,
                        contentPadding = PaddingValues(top = insets.calculateTopPadding() + 64.dp, bottom = insets.calculateBottomPadding() + 64.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        items(n.value) { i -> Box(Modifier.graphicsLayer { translationY = swipe.y }.semantics { contentDescription = context.getString(R.string.viewer_page_name, i + 1) }) { page(i, (width * drawn).toInt()) } }
                    }
                }
                // Zoom without a pinch (TalkBack, one hand).
                Row(Modifier.align(Alignment.BottomEnd).navigationBarsPadding().padding(8.dp).background(Backdrop.copy(alpha = 0.6f), RoundedCornerShape(Radii.radiusMd))) {
                    listOf(
                        Triple(R.string.viewer_zoom_out, LucidePaths.ZoomOut, 1 / ZOOM_STEP) to "viewer-zoom-out",
                        Triple(R.string.viewer_zoom_in, LucidePaths.ZoomIn, ZOOM_STEP) to "viewer-zoom-in",
                    ).forEach { (button, tag) ->
                        val (word, icon, factor) = button
                        val label = stringResource(word)
                        IconButton(
                            onClick = {
                                zoomBy(factor, Offset(width / 2f, height / 2f))
                                drawn = zoom.coerceAtMost(PDF_SHARP)
                            },
                            modifier = Modifier.testTag(tag).semantics { contentDescription = label },
                        ) { Ico(icon, LocalColors.current.foreground) }
                    }
                }
            }
            Loaded.Failed -> LoadFailed()
            Loaded.Loading -> Unit
        }
    }
}

/** Two fingers' zoom, taken before the pages scroll; [onEnd] when they're off. */
private fun Modifier.pinch(onZoom: (factor: Float, centroid: Offset) -> Unit, onEnd: () -> Unit): Modifier = pointerInput(Unit) {
    awaitEachGesture {
        awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        var pinched = false
        do {
            val event = awaitPointerEvent(PointerEventPass.Initial)
            if (event.changes.count { it.pressed } > 1) {
                pinched = true
                val factor = event.calculateZoom()
                if (factor != 1f) onZoom(factor, event.calculateCentroid(useCurrent = false))
                event.changes.forEach { it.consume() }
            }
        } while (event.changes.any { it.pressed })
        if (pinched) onEnd()
    }
}

@Composable
private fun PdfPage(doc: PdfPages, index: Int, width: Int) {
    val page by produceState<ImageBitmap?>(null, doc, index, width) { value = doc.render(index, width)?.asImageBitmap() }
    val p = page
    if (p == null) {
        // Until it's drawn: a sheet's shape (A4), so the pages below don't jump far.
        Box(Modifier.fillMaxWidth().aspectRatio(1 / 1.414f).background(LocalColors.current.muted))
    } else {
        Image(p, contentDescription = null, contentScale = ContentScale.FillWidth, modifier = Modifier.fillMaxWidth().aspectRatio(p.width.toFloat() / p.height))
    }
}

/**
 * The viewer's frame: the backdrop, [content], and over it the bar with the name, Close, and the
 * [actions] (Share, Download, Remove). In the dark theme's colours, whatever the app's.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ViewerFrame(name: String, onClose: () -> Unit, actions: ViewerActions?, swipe: ViewerSwipe, fades: Boolean, note: String? = null, content: @Composable () -> Unit) {
    val dark = remember { EnsydoColors(true) }
    CompositionLocalProvider(LocalColors provides dark) {
        EnsydoMaterial(true) {
            // Pulled to close, a picture's backdrop fades (read while drawing, no recomposition). What's shown
            // moves in its own layer, inside the node the finger drags, so the drag isn't moved under the finger.
            Box(
                Modifier.fillMaxSize()
                    .drawBehind { drawRect(Backdrop, alpha = if (fades) swipe.backdrop else 1f) }
                    .onSizeChanged { swipe.height = it.height.toFloat() }
                    .testTag("attachment-viewer"),
            ) {
                content()
                val close = stringResource(R.string.viewer_close)
                TopAppBar(
                    title = { Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    navigationIcon = {
                        IconButton(onClick = onClose, modifier = Modifier.testTag("viewer-close").semantics { contentDescription = close }) {
                            Ico(LucidePaths.X, dark.foreground)
                        }
                    },
                    actions = {
                        if (note != null) Txt(note, Type.body, dark.foreground, Modifier.padding(horizontal = 4.dp).testTag("viewer-page"))
                        if (actions != null) {
                            // @feature:attachments.edit-picture
                            actions.onEdit?.let { onEdit ->
                                val edit = stringResource(R.string.picture_edit)
                                IconButton(onClick = onEdit, modifier = Modifier.testTag("viewer-edit").semantics { contentDescription = edit }) {
                                    Ico(LucidePaths.Pencil, dark.foreground)
                                }
                            }
                            val share = stringResource(R.string.attachment_share)
                            val download = stringResource(R.string.attachment_download)
                            IconButton(onClick = actions.onShare, modifier = Modifier.testTag("viewer-share").semantics { contentDescription = share }) {
                                Ico(LucidePaths.Share2, dark.foreground)
                            }
                            IconButton(onClick = actions.onDownload, modifier = Modifier.testTag("viewer-download").semantics { contentDescription = download }) {
                                Ico(LucidePaths.Download, dark.foreground)
                            }
                            actions.onRemove?.let { onRemove ->
                                val remove = stringResource(R.string.attachment_remove)
                                IconButton(onClick = onRemove, modifier = Modifier.testTag("viewer-remove").semantics { contentDescription = remove }) {
                                    Ico(LucidePaths.Trash2, dark.foreground)
                                }
                            }
                        }
                    },
                    colors = TopAppBarDefaults.topAppBarColors(
                        containerColor = Backdrop.copy(alpha = 0.6f),
                        titleContentColor = dark.foreground,
                        navigationIconContentColor = dark.foreground,
                        actionIconContentColor = dark.foreground,
                    ),
                    modifier = Modifier.align(Alignment.TopCenter),
                )
            }
        }
    }
}

@Composable
internal fun LoadFailed() {
    Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
        Txt(stringResource(R.string.attachment_load_failed), Type.body, LocalColors.current.foreground, Modifier.announced().testTag("viewer-failed"), maxLines = 3)
    }
}

/**
 * Pinch and drag to zoom and pan (1× to 5×, kept on screen); a double tap zooms in at the tap, or
 * back out. Not zoomed, one finger pulled up or down closes it ([PictureSwipe], [swipe]); zoomed,
 * a drag pans and never closes. Not zoomed, one finger pulled sideways pages ([onPage]: -1, 1).
 * All of it without the gestures too: TalkBack's actions; a keyboard's + and -, and its arrows, which pan or page.
 */
@Composable
internal fun Modifier.zoomable(swipe: ViewerSwipe, onClose: () -> Unit, onPage: ((Int) -> Unit)? = null): Modifier {
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    var size by remember { mutableStateOf(IntSize.Zero) }
    val close by rememberUpdatedState(onClose)
    val turn by rememberUpdatedState(onPage)
    // Read fresh: the gesture's loop outlives a change of the Animations setting.
    val motion by rememberUpdatedState(LocalMotion.current)
    fun clamp(o: Offset, s: Float): Offset {
        val maxX = size.width * (s - 1) / 2
        val maxY = size.height * (s - 1) / 2
        return Offset(o.x.coerceIn(-maxX, maxX), o.y.coerceIn(-maxY, maxY))
    }
    fun zoomBy(factor: Float) {
        val s = (scale * factor).coerceIn(1f, MAX_ZOOM)
        offset = clamp(offset * (s / scale), s)
        scale = s
    }
    val source = remember { MutableInteractionSource() }
    val zoomIn = stringResource(R.string.viewer_zoom_in)
    val zoomOut = stringResource(R.string.viewer_zoom_out)
    val closeLabel = stringResource(R.string.viewer_close)
    val previous = stringResource(R.string.viewer_previous)
    val next = stringResource(R.string.viewer_next)
    return this
        .onSizeChanged { size = it }
        .onKeyEvent { e ->
            val by = size.width / 8f
            val act: () -> Unit = when (e.key) {
                Key.Plus, Key.Equals, Key.NumPadAdd -> ({ zoomBy(ZOOM_STEP) })
                Key.Minus, Key.NumPadSubtract -> ({ zoomBy(1 / ZOOM_STEP) })
                Key.DirectionLeft -> if (scale > 1f) ({ offset = clamp(offset + Offset(by, 0f), scale) }) else turn?.let { { it(-1) } } ?: return@onKeyEvent false
                Key.DirectionRight -> if (scale > 1f) ({ offset = clamp(offset - Offset(by, 0f), scale) }) else turn?.let { { it(1) } } ?: return@onKeyEvent false
                Key.DirectionUp -> if (scale > 1f) ({ offset = clamp(offset + Offset(0f, by), scale) }) else return@onKeyEvent false
                Key.DirectionDown -> if (scale > 1f) ({ offset = clamp(offset - Offset(0f, by), scale) }) else return@onKeyEvent false
                else -> return@onKeyEvent false
            }
            if (e.type == KeyEventType.KeyDown) act()
            true
        }
        .indication(source, FocusRing)
        .pointerInput(Unit) {
            size = this.size
            detectTapGestures(onDoubleTap = { at ->
                if (scale > 1f) {
                    scale = 1f
                    offset = Offset.Zero
                } else {
                    val center = Offset(this.size.width / 2f, this.size.height / 2f)
                    scale = DOUBLE_TAP_ZOOM
                    offset = clamp((center - at) * (DOUBLE_TAP_ZOOM - 1), DOUBLE_TAP_ZOOM)
                }
            })
        }
        .pointerInput(Unit) {
            size = this.size
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false)
                // Taken mid-way back, not zoomed: the finger has it at once.
                var pulling: Boolean? = if (swipe.y != 0f && scale <= 1f) true else null
                var transforming = false
                // Taken from the system (its Back gesture) or by another handler: it goes back, never closes.
                var cancelled = false
                swipe.grab()
                val tracker = VelocityTracker()
                tracker.addPointerInputChange(down)
                var moved = Offset.Zero
                // How far one finger went in all, and whether it stayed one (a pinch never pages).
                var went = Offset.Zero
                var alone = true
                do {
                    val event = awaitPointerEvent()
                    if (event.changes.any { it.isConsumed }) {
                        cancelled = true
                        break
                    }
                    val fingers = event.changes.count { it.pressed }
                    if (fingers > 1 || scale > 1f) alone = false
                    if (fingers == 1) went += event.calculatePan()
                    // A second finger, or zoomed meanwhile (a double tap): no longer a pull.
                    if ((fingers > 1 || scale > 1f) && pulling == true) swipe.goBack(PictureSwipe.back(motion))
                    if (fingers > 1 || (pulling == true && scale > 1f)) pulling = false
                    if (pulling == null) {
                        moved += event.calculatePan()
                        if (moved.getDistance() > viewConfiguration.touchSlop) {
                            pulling = scale <= 1f && abs(moved.y) > abs(moved.x)
                        }
                    }
                    val finger = event.changes.firstOrNull { it.id == down.id }
                    // Every point, the lift and the batched ones too: held still before letting go is no flick.
                    finger?.let { tracker.addPointerInputChange(it) }
                    if (pulling == true && finger != null && finger.pressed) {
                        swipe.pull((finger.position.y - finger.previousPosition.y) * PictureSwipe.FOLLOW)
                        finger.consume()
                    } else if (pulling == false) {
                        val zoom = event.calculateZoom()
                        val pan = event.calculatePan()
                        if (zoom != 1f || pan != Offset.Zero) {
                            transforming = true
                            val centroid = event.calculateCentroid(useCurrent = false)
                            val center = Offset(this.size.width / 2f, this.size.height / 2f)
                            val s = (scale * zoom).coerceIn(1f, MAX_ZOOM)
                            // The point under the fingers stays under them.
                            val o = (offset - (centroid - center)) * (s / scale) + (centroid - center) + pan
                            scale = s
                            offset = clamp(o, s)
                        }
                        if (transforming) event.changes.forEach { if (it.positionChanged()) it.consume() }
                    }
                } while (event.changes.any { it.pressed })
                if (alone && !cancelled && pulling == false && abs(went.x) > abs(went.y) && abs(went.x) > size.width / 4) {
                    turn?.invoke(if (went.x < 0) 1 else -1)
                }
                if (pulling == true && !cancelled && scale <= 1f) {
                    val v = tracker.calculateVelocity().y
                    if (PictureSwipe.closes(swipe.y, v / 1000f, swipe.height)) close() else swipe.goBack(PictureSwipe.back(motion), v)
                } else if (swipe.y != 0f) {
                    swipe.goBack(PictureSwipe.back(motion))
                }
            }
        }
        .graphicsLayer {
            scaleX = scale
            scaleY = scale
            translationX = offset.x
            translationY = offset.y + swipe.y
        }
        // After the layer: what TalkBack outlines is the picture where it is now.
        .focusable(interactionSource = source)
        .semantics {
            customActions = listOfNotNull(
                CustomAccessibilityAction(closeLabel) { close(); true },
                turn?.let { page -> CustomAccessibilityAction(previous) { page(-1); true } },
                turn?.let { page -> CustomAccessibilityAction(next) { page(1); true } },
                CustomAccessibilityAction(zoomIn) { zoomBy(ZOOM_STEP); true }.takeIf { scale < MAX_ZOOM },
                CustomAccessibilityAction(zoomOut) { zoomBy(1 / ZOOM_STEP); true }.takeIf { scale > 1f },
            )
        }
}

private const val PDF_SHARP = 2f
private const val PDF_MAX_BYTES = 30 * 1024 * 1024
/** One press of Zoom in or out (the web's). */
private const val ZOOM_STEP = 1.25f
private const val MAX_ZOOM = 5f
private const val DOUBLE_TAP_ZOOM = 2.5f

/**
 * [file]'s picture, no bigger than needed to fill [screen] (a power-of-two sample), turned as its
 * EXIF says; null when it isn't one. Blocking: off the main thread.
 */
internal fun decodeImage(file: File, screen: IntSize): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    val turn = runCatching {
        when (ExifInterface(file.path).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
            ExifInterface.ORIENTATION_ROTATE_90 -> 90
            ExifInterface.ORIENTATION_ROTATE_180 -> 180
            ExifInterface.ORIENTATION_ROTATE_270 -> 270
            else -> 0
        }
    }.getOrDefault(0)
    // Turned a quarter, the picture's width fills the screen's height.
    val (w, h) = if (turn % 180 == 0) bounds.outWidth to bounds.outHeight else bounds.outHeight to bounds.outWidth
    val sample = sampleSize(w, h, screen.width.coerceAtLeast(1), screen.height.coerceAtLeast(1))
    val bitmap = BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
    if (turn == 0) return bitmap
    return Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, Matrix().apply { postRotate(turn.toFloat()) }, true)
        .also { if (it !== bitmap) bitmap.recycle() }
}

/** The largest power of two that keeps a [w]×[h] picture at least as big as [maxW]×[maxH] on one side (fitted, it fills the screen). */
internal fun sampleSize(w: Int, h: Int, maxW: Int, maxH: Int): Int {
    var s = 1
    while (w / (s * 2) >= maxW || h / (s * 2) >= maxH) s *= 2
    return s
}

/**
 * The bitmap a [pageWidth]×[pageHeight] page is drawn into, [width] pixels wide, or narrower when
 * that would take more than [PDF_MAX_BYTES] (a canvas refuses a bitmap of 100 MB).
 */
internal fun pdfRenderSize(width: Int, pageWidth: Int, pageHeight: Int): IntSize {
    val ratio = pageHeight.coerceAtLeast(1).toDouble() / pageWidth.coerceAtLeast(1)
    val w = min(width.coerceAtLeast(1), sqrt(PDF_MAX_BYTES / (4 * ratio)).toInt()).coerceAtLeast(1)
    return IntSize(w, (w * ratio).toInt().coerceIn(1, PDF_MAX_BYTES / (4 * w)))
}

/**
 * A PDF's pages through the platform's [PdfRenderer], one call at a time (it allows no more),
 * all off the main thread. Opened at the first call; [close] closes it once calls are done.
 */
private class PdfPages(private val file: File, private val closer: CoroutineScope) {
    private val lock = Mutex()
    private var fd: ParcelFileDescriptor? = null
    private var renderer: PdfRenderer? = null
    private var closed = false

    /** How many pages; null when it isn't a PDF that opens. */
    suspend fun count(): Int? = use { it.pageCount }

    /** Page [index] [width] pixels wide, on white; null when it can't be drawn. */
    suspend fun render(index: Int, width: Int): Bitmap? = use { r ->
        r.openPage(index).use { page ->
            val (w, h) = pdfRenderSize(width, page.width, page.height)
            Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).also { b ->
                // A page's paper is white, as printed, in either theme.
                b.eraseColor(android.graphics.Color.WHITE)
                page.render(b, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
            }
        }
    }

    private suspend fun <T> use(block: (PdfRenderer) -> T): T? = withContext(Dispatchers.IO) {
        lock.withLock {
            if (closed) return@withLock null
            runCatching {
                val r = renderer ?: run {
                    val d = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).also { fd = it }
                    PdfRenderer(d).also { renderer = it }
                }
                block(r)
            }.getOrNull()
        }
    }

    fun close() {
        closer.launch {
            lock.withLock {
                closed = true
                runCatching { renderer?.close() }
                runCatching { fd?.close() }
                renderer = null
                fd = null
            }
        }
    }
}
