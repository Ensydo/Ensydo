package com.ensydo.nativeapp.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.graphics.pdf.PdfRenderer
import android.media.ExifInterface
import android.os.ParcelFileDescriptor
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.FileProvider
import com.ensydo.nativeapp.AttachmentViewer
import com.ensydo.nativeapp.HandOff
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.Viewing
import com.ensydo.nativeapp.ui.lucide.X
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/** The viewer's backdrop: a photo's, black whatever the theme (the web's viewer). */
private val Backdrop = Color.Black

/**
 * The attachments' viewer on screen (the web's AttachmentViewer.svelte): a picture or a PDF the
 * [viewer] shows, full screen over everything (a dialog, so over the card's sheet too), and the
 * files it hands to other apps, started here, where the activity is. [onNoApp] says so on the
 * card when no app takes one.
 */
// @feature:attachments.viewer
@Composable
fun AttachmentViewerHost(viewer: AttachmentViewer, onNoApp: (item: String) -> Unit) {
    val context = LocalContext.current
    LaunchedEffect(viewer) {
        viewer.handOffs.collect { h ->
            if (handOff(context, h)) {
                viewer.handedOff(h)
            } else {
                viewer.unhandled(h)
                onNoApp(h.item)
            }
        }
    }
    val shown by viewer.shown.collectAsState()
    val v = shown ?: return
    Dialog(
        onDismissRequest = viewer::close,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        when (v) {
            is Viewing.Image -> ImageViewer(v, viewer::close) { viewer.cannotShow(v) }
            is Viewing.Pdf -> PdfViewer(v, viewer.work, viewer::close) { viewer.cannotShow(v) }
        }
    }
}

/** Hands [h] to another app (`ACTION_VIEW`, a read grant on its `content:` URI, the system's chooser); false when none takes it. */
private suspend fun handOff(context: Context, h: HandOff): Boolean {
    val view = Intent(Intent.ACTION_VIEW)
        .setDataAndType(FileProvider.getUriForFile(context, "${context.packageName}.files", h.file, h.name.ifEmpty { h.file.name }), h.mime)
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

/** A picture, decoded off the main thread at the screen's size; pinch, drag and double-tap zoom. */
@Composable
private fun ImageViewer(v: Viewing.Image, onClose: () -> Unit, onCannotShow: () -> Unit) {
    val screen = LocalWindowInfo.current.containerSize
    val image by produceState<Loaded<ImageBitmap>>(Loaded.Loading, v.file) {
        value = withContext(Dispatchers.IO) { runCatching { decodeImage(v.file, screen)?.asImageBitmap() }.getOrNull() }?.let { Loaded.Ok(it) } ?: Loaded.Failed
    }
    // A type this device can't draw (SVG; AVIF before Android 12) or too big: another app may.
    LaunchedEffect(image) { if (image == Loaded.Failed) onCannotShow() }
    ImageViewerContent(v.name, image, onClose)
}

/** What a viewer has loaded. */
internal sealed interface Loaded<out T> {
    data object Loading : Loaded<Nothing>
    data object Failed : Loaded<Nothing>
    class Ok<T>(val value: T) : Loaded<T>
}

/** The picture viewer, drawn: its bar and the picture (or why there's none). */
@Composable
internal fun ImageViewerContent(name: String, image: Loaded<ImageBitmap>, onClose: () -> Unit) {
    ViewerFrame(name, onClose) {
        when (image) {
            is Loaded.Ok -> Image(
                image.value,
                contentDescription = name,
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxSize().zoomable().testTag("viewer-image"),
            )
            Loaded.Failed -> LoadFailed()
            Loaded.Loading -> Unit
        }
    }
}

/** A PDF's pages, each rendered off the main thread at the screen's width as it scrolls in. */
@Composable
private fun PdfViewer(v: Viewing.Pdf, work: CoroutineScope, onClose: () -> Unit, onCannotShow: () -> Unit) {
    val doc = remember(v.file) { PdfPages(v.file, work) }
    DisposableEffect(doc) { onDispose { doc.close() } }
    val count by produceState<Loaded<Int>>(Loaded.Loading, doc) {
        value = doc.count()?.let { Loaded.Ok(it) } ?: Loaded.Failed
    }
    // One the platform's renderer can't open (encrypted, broken): another app may.
    LaunchedEffect(count) { if (count == Loaded.Failed) onCannotShow() }
    ViewerFrame(v.name, onClose) {
        when (val n = count) {
            is Loaded.Ok -> BoxWithConstraints(Modifier.fillMaxSize()) {
                val width = constraints.maxWidth
                val insets = WindowInsets.safeDrawing.asPaddingValues()
                LazyColumn(
                    Modifier.fillMaxSize().testTag("viewer-pdf"),
                    contentPadding = PaddingValues(top = insets.calculateTopPadding() + 64.dp, bottom = insets.calculateBottomPadding() + 16.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    items(n.value) { i -> PdfPage(doc, i, width) }
                }
            }
            Loaded.Failed -> LoadFailed()
            Loaded.Loading -> Unit
        }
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

/** The viewer's frame: the backdrop, [content], and over it the bar with the name and Close. In the dark theme's colours, whatever the app's. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ViewerFrame(name: String, onClose: () -> Unit, content: @Composable () -> Unit) {
    val dark = remember { EnsydoColors(true) }
    CompositionLocalProvider(LocalColors provides dark) {
        EnsydoMaterial(true) {
            Box(Modifier.fillMaxSize().background(Backdrop).testTag("attachment-viewer")) {
                content()
                val close = stringResource(R.string.viewer_close)
                TopAppBar(
                    title = { Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    navigationIcon = {
                        IconButton(onClick = onClose, modifier = Modifier.testTag("viewer-close").semantics { contentDescription = close }) {
                            Ico(LucidePaths.X, dark.foreground)
                        }
                    },
                    colors = TopAppBarDefaults.topAppBarColors(
                        containerColor = Backdrop.copy(alpha = 0.6f),
                        titleContentColor = dark.foreground,
                        navigationIconContentColor = dark.foreground,
                    ),
                    modifier = Modifier.align(Alignment.TopCenter),
                )
            }
        }
    }
}

@Composable
private fun LoadFailed() {
    Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
        Txt(stringResource(R.string.attachment_load_failed), Type.body, LocalColors.current.foreground, Modifier.testTag("viewer-failed"), maxLines = 3)
    }
}

/** Pinch and drag to zoom and pan (1× to 5×, kept on screen); a double tap zooms in at the tap, or back out. */
@Composable
private fun Modifier.zoomable(): Modifier {
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    var size by remember { mutableStateOf(IntSize.Zero) }
    fun clamp(o: Offset, s: Float): Offset {
        val maxX = size.width * (s - 1) / 2
        val maxY = size.height * (s - 1) / 2
        return Offset(o.x.coerceIn(-maxX, maxX), o.y.coerceIn(-maxY, maxY))
    }
    return this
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
            detectTransformGestures { centroid, pan, zoom, _ ->
                val center = Offset(this.size.width / 2f, this.size.height / 2f)
                val s = (scale * zoom).coerceIn(1f, MAX_ZOOM)
                // The point under the fingers stays under them.
                val o = (offset - (centroid - center)) * (s / scale) + (centroid - center) + pan
                scale = s
                offset = clamp(o, s)
            }
        }
        .graphicsLayer {
            scaleX = scale
            scaleY = scale
            translationX = offset.x
            translationY = offset.y
        }
}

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
            val w = width.coerceAtLeast(1)
            val h = (w.toLong() * page.height / page.width.coerceAtLeast(1)).toInt().coerceAtLeast(1)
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
