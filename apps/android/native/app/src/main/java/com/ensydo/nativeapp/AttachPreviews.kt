package com.ensydo.nativeapp

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.pdf.PdfRenderer
import android.media.ExifInterface
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import android.util.LruCache
import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.reading.FileTexts
import java.io.File
import java.io.InputStream
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.max
import kotlin.math.roundToInt
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * An attachment's preview on its card (the web's previews.ts `Preview`): a picture's thumbnail, a
 * video's frame and length, a PDF's first page and page count, a text's first lines. Made on this
 * device, held in memory only: nothing decrypted goes to disk for it beyond the core's opened file,
 * which is discarded at once.
 */
@Immutable
class Preview(
    val image: ImageBitmap? = null,
    /** A video's or recording's length (ms). */
    val duration: Long? = null,
    /** A PDF's pages. */
    val pages: Int? = null,
    /** A text's first lines. */
    val lines: List<String>? = null,
    /** A recording's waveform: [AudioWave.BARS] bars from 0 to 1. */
    val peaks: List<Float>? = null,
) {
    // Content: never in a log.
    override fun toString() = "Preview"

    internal val bytes: Int get() = (image?.let { it.width * it.height * 4 } ?: 0) + (lines?.sumOf { it.length * 2 } ?: 0) + (peaks?.size?.times(16) ?: 0) + 64
}

/** Where a card's tiles get their previews ([AttachPreviews]; a test's own). */
interface PreviewSource {
    /** [id]'s preview when it's in memory now, without waiting: the first frame draws it at once. */
    fun known(id: String): Preview?

    /** [a]'s preview (a file of [item]): from memory or made now, off the main thread; null when there's none. */
    suspend fun preview(item: String, a: CardAttachment): Preview?

    /** The thumbnail of a picture on its way ([transfer]) from its own bytes at [source], in memory now. */
    fun knownLocal(transfer: String): Preview?

    /** The thumbnail of a picture on its way ([transfer]) from its own bytes at [source] (hb4sVXgG). */
    suspend fun local(transfer: String, source: String): Preview?
}

/** What becomes of a new task's card's previews as its files go ([AttachActions]): taken off, or up with their task. */
// @feature:tasks.add-card-picks
interface StagedPreviews {
    /** Staged file [id] was taken off its card, or its card went without it. */
    fun dropStaged(id: String)

    /** Staged file [id] goes up as [transfer]. */
    fun carry(id: String, transfer: String)

    /** [transfer] wasn't taken by a core. */
    fun dropComing(transfer: String)
}

/**
 * The cards' previews (the web's previews.ts): made only for the tiles about to be seen (they ask),
 * at most [RUNNING] at a time, from the file the core opens and decrypts ([open], as the viewer
 * does; [FilesHub.openQuietly], so no viewer shows it), scaled to about [THUMB] px, then the
 * opened file is discarded. Kept in memory ([LruCache] by bytes), by attachment id. A picture
 * attached from this device shows from its own bytes while it goes up, and that thumbnail becomes
 * its preview once it's attached (the web's `knownPreviews` `local`), so it isn't fetched again.
 */
// @feature:attachments.add
class AttachPreviews(
    private val files: FilesHub,
    /** An opened file's name to its file; null when it isn't one. */
    private val resolve: (String) -> File?,
    /** Deletes an opened file. */
    private val discard: (String) -> Unit,
    /** Sends the core's `open`; false when no core took it. */
    private val open: (item: String, id: String, transfer: String) -> Boolean,
    /** A picture's own bytes on this device (a `content:` URI), as a thumbnail; null when it can't be read. */
    private val readLocal: (source: String) -> Bitmap?,
    private val scope: CoroutineScope,
    private val io: CoroutineDispatcher = Dispatchers.IO,
    /** A kind's preview from its opened file; null when it has none. */
    private val make: (kind: String, file: File) -> Preview? = ::makePreview,
    /** The PDFs being rendered, across runs (FileTexts' guard): one that ended the app isn't tried again. */
    private val trying: FileTexts.Trying? = null,
    /** Whether the network costs by the byte: files over [FileTexts.METERED_MAX] wait for another one. */
    private val metered: () -> Boolean = { false },
    cacheBytes: Int = defaultCacheBytes(),
    /** A staged file's preview of [kind] from its own bytes at [source] (a `content:` URI); null when it has none. Blocking. */
    private val makeLocal: (kind: String, source: String) -> Preview? = { kind, source -> if (kind == "image") readLocal(source)?.let { Preview(ready(it)) } else null },
) : PreviewSource, StagedPreviews {
    private val cache = object : LruCache<String, Preview>(cacheBytes) {
        override fun sizeOf(key: String, value: Preview) = value.bytes
    }

    /** Files with no preview (not what they say, too large): not tried again this run. */
    private val none = ConcurrentHashMap.newKeySet<String>()
    private val making = ConcurrentHashMap<String, Making>()

    /** A preview being made, and how many tiles wait for it ([waiters]: changed only in [making]'s `compute`). */
    private class Making(val job: Deferred<Preview?>) {
        var waiters = 0
    }
    private val lane = Semaphore(RUNNING)

    @Volatile
    private var jobs: Job = SupervisorJob()

    /** Staged files taken off their card or gone up with their task: what's made for them after isn't kept. */
    private val gone = ConcurrentHashMap.newKeySet<String>()

    /** Pictures on their way, by transfer: their own bytes' thumbnails. */
    private val coming = ConcurrentHashMap<String, Preview>()

    init {
        // Attached: the picture's own thumbnail is its preview from now on.
        scope.launch {
            files.ended.collect { e ->
                val t = e.transfer ?: return@collect
                if (e.call != "attach" && e.call != "replace") return@collect
                val p = coming.remove(t) ?: return@collect
                if ((e.outcome == "attached" || e.outcome == "replaced") && e.id != null) cache.put(e.id, p)
            }
        }
    }

    override fun known(id: String): Preview? = cache.get(id)

    override suspend fun preview(item: String, a: CardAttachment): Preview? = shared(a) { one(item, a) }

    /** [a]'s preview from memory, else made once by [work] for all the tiles that ask, in one of the [RUNNING] lanes. */
    private suspend fun shared(a: CardAttachment, work: suspend () -> Preview?): Preview? {
        cache.get(a.id)?.let { return it }
        if (!previewable(a) || a.id in none) return null
        var made: Making? = null
        val m = making.compute(a.id) { _, old ->
            (old ?: Making(scope.async(jobs + io, CoroutineStart.LAZY) { lane.withPermit { cache.get(a.id) ?: work() } }).also { made = it })
                .also { it.waiters++ }
        }!!
        made?.let { n ->
            n.job.invokeOnCompletion { making.remove(a.id, n) }
            n.job.start()
        }
        try {
            return m.job.await()
        } finally {
            // The last tile waiting for it is gone (scrolled away, the card closed): its slot is freed.
            var last = false
            making.compute(a.id) { _, cur -> if (cur === m && --cur.waiters == 0) null.also { last = true } else cur }
            if (last) m.job.cancel()
        }
    }

    // @feature:tasks.add-card-picks
    /**
     * The previews of a new task's card's staged files ([file] by its id, as the card holds it
     * now; its tiles ask for them by the files' ids): made from their own bytes on this device
     * ([makeLocal]), as a task's are, and kept by the file's id until it's taken off the card
     * ([dropStaged]) or goes up with its task ([carry]).
     */
    fun staged(file: (id: String) -> DraftFile?): PreviewSource =
        object : PreviewSource {
            override fun known(id: String): Preview? = cache.get(id)

            override suspend fun preview(item: String, a: CardAttachment): Preview? = file(a.id)?.let { f -> shared(a) { stagedOne(f, a) } }

            override fun knownLocal(transfer: String): Preview? = this@AttachPreviews.knownLocal(transfer)

            override suspend fun local(transfer: String, source: String): Preview? = this@AttachPreviews.local(transfer, source)
        }

    /** Staged file [id] was taken off its card, or its card went: its preview goes, and one being made isn't kept. */
    override fun dropStaged(id: String) {
        gone.add(id)
        cache.remove(id)
    }

    /** Staged file [id] goes up as [transfer] (its task was added): its preview is the upload's, then the attachment's, so nothing is made again. */
    override fun carry(id: String, transfer: String) {
        gone.add(id)
        cache.remove(id)?.let { coming[transfer] = it }
    }

    /** No core took [transfer]: no end will take its preview out of [coming]. */
    override fun dropComing(transfer: String) {
        coming.remove(transfer)
    }

    /** [f]'s preview made now from its own bytes; null when it has none. Off the main thread, in a lane. */
    private suspend fun stagedOne(f: DraftFile, a: CardAttachment): Preview? {
        if (f.id in gone) return null
        val source = f.uri.toString()
        // A PDF whose rendering ended the app before isn't tried again (keyed by its place, not named in the record).
        val guard = if (a.kind == "pdf") trying?.let { "local:" + digest(source) } else null
        if (guard != null && trying?.has(guard) == true) {
            none.add(f.id)
            return null
        }
        guard?.let { trying?.start(it) }
        val p = runCatching { makeLocal(a.kind, source) }.getOrNull()
        guard?.let { trying?.done(it) }
        // Reset, or no one waits any more: nothing of it is kept.
        currentCoroutineContext().ensureActive()
        if (p == null) {
            none.add(f.id)
            return null
        }
        cache.put(f.id, p)
        // Taken off meanwhile: not kept.
        if (f.id in gone) cache.remove(f.id)
        return p
    }

    override fun knownLocal(transfer: String): Preview? = coming[transfer]

    override suspend fun local(transfer: String, source: String): Preview? {
        coming[transfer]?.let { return it }
        // Under this account's jobs: a [reset] meanwhile stops it, and it keeps nothing after one.
        val run = jobs
        return withContext(io) {
            val me = currentCoroutineContext()[Job]!!
            val link = run.invokeOnCompletion { me.cancel() }
            try {
                lane.withPermit {
                    if (!run.isActive) return@withPermit null
                    coming[transfer] ?: runCatching { readLocal(source) }.getOrNull()?.let { b ->
                        Preview(ready(b)).also { p ->
                            if (!run.isActive) return@withPermit null
                            coming[transfer] = p
                            // Its upload ended meanwhile: no end will take it out of [coming] any more.
                            if (files.uploads.value.none { it.transfer == transfer }) coming.remove(transfer, p)
                        }
                    }
                }
            } finally {
                link.dispose()
            }
        }
    }

    /** The account goes: nothing of it stays in memory. */
    fun reset() {
        jobs.cancel()
        jobs = SupervisorJob()
        making.clear()
        cache.evictAll()
        none.clear()
        coming.clear()
        gone.clear()
    }

    /** [a]'s preview made now; null when there's none (kept so) or it couldn't be had now (tried again later). */
    @OptIn(ExperimentalCoroutinesApi::class)
    private suspend fun one(item: String, a: CardAttachment): Preview? {
        if (a.kind == "pdf" && trying?.has(a.id) == true) {
            // Rendering it ended the app before: not tried again.
            none.add(a.id)
            return null
        }
        // On mobile data a large file waits for another network (not kept as none).
        if ((a.size ?: 0L) > FileTexts.METERED_MAX && metered()) return null
        val transfer = files.transferName()
        val end = CompletableDeferred<FilesNote.Done>()
        // Nobody waits for it any more: its plaintext goes.
        files.openQuietly(transfer) { e -> if (!end.complete(e)) e.file?.let(discard) }
        try {
            if (!open(item, a.id, transfer)) {
                files.dropQuiet(transfer)
                return null
            }
            // A lost end doesn't hold a slot: a late one is discarded by the callback above.
            val e = withTimeoutOrNull(OPEN_WAIT_MS) { end.await() } ?: return null
            val file = e.file?.takeIf { e.outcome == "opened" }?.let(resolve)?.takeIf { it.canRead() }
            if (file == null) {
                // Offline or cancelled: tried again the next time it shows.
                currentCoroutineContext().ensureActive()
                if (e.code in GONE) none.add(a.id)
                return null
            }
            if (a.kind == "pdf") trying?.start(a.id)
            val p = runCatching { make(a.kind, file) }.getOrNull()
            if (a.kind == "pdf") trying?.done(a.id)
            // Reset or no one waits any more: nothing of it is kept.
            currentCoroutineContext().ensureActive()
            if (p == null) none.add(a.id) else cache.put(a.id, p)
            return p
        } finally {
            end.cancel()
            if (!end.isCancelled) end.getCompleted().file?.let(discard)
        }
    }

    companion object {
        /** A thumbnail's longer side (px): a tile at 3× (the web's `THUMB`). */
        const val THUMB = 360

        /** At most two previews made at a time: each holds a decrypted file (the web's `RUNNING`). */
        const val RUNNING = 2

        /** How long an open may take before its slot goes to the next file (ms). */
        internal const val OPEN_WAIT_MS = 120_000L

        /** The core's codes for a file no later try gets either. */
        private val GONE = setOf("corrupt", "not_found")

        /** The largest file of a kind that gets a preview (bytes; the web's `LIMIT`): the badge stays for larger ones. */
        private val LIMIT = mapOf(
            "image" to 40_000_000L,
            "video" to 60_000_000L,
            "pdf" to 40_000_000L,
            "audio" to 25_000_000L,
            "text" to 2_000_000L,
        )

        /** Whether a preview is made for [a] (the web's `previewable`; drawings aren't shown from one here yet). */
        fun previewable(a: CardAttachment): Boolean {
            val limit = LIMIT[a.kind] ?: return false
            return (a.size ?: 0L) <= limit
        }

        private fun defaultCacheBytes(): Int = (Runtime.getRuntime().maxMemory() / 16).coerceAtMost(32L * 1024 * 1024).toInt()

        /** [b] as Compose draws it, sent to the GPU's side ahead of its first draw. */
        internal fun ready(b: Bitmap): ImageBitmap = b.also { it.prepareToDraw() }.asImageBitmap()

        /** [kind]'s preview from its [file]; null when it has none. Blocking: off the main thread. */
        fun makePreview(kind: String, file: File): Preview? = when (kind) {
            "image" -> thumbOf(file.path)?.let { Preview(ready(it)) }
            "video" -> videoPreview(file)
            "audio" -> AudioWave.of(file)
            "pdf" -> pdfPreview(file)
            "text" -> textPreview(FileTexts.startOf(file))
            else -> null
        }

        private const val TEXT_LINES = 16
        private const val TEXT_CHARS = 80

        /** A picture file's thumbnail, turned as its EXIF says; null when it isn't one. */
        fun thumbOf(path: String): Bitmap? = thumb({ File(path).inputStream() }) { runCatching { ExifInterface(path) }.getOrNull() }

        /** A picture's thumbnail from its `content:` URI ([readLocal]). */
        fun thumbOf(resolver: ContentResolver, source: String): Bitmap? {
            val uri = Uri.parse(source)
            return thumb({ resolver.openInputStream(uri) ?: error("unreadable") }) {
                runCatching { resolver.openInputStream(uri)?.use { ExifInterface(it) } }.getOrNull()
            }
        }

        private fun thumb(input: () -> InputStream, exif: () -> ExifInterface?): Bitmap? {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            input().use { BitmapFactory.decodeStream(it, null, bounds) }
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
            var sample = 1
            while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= THUMB) sample *= 2
            val decoded = input().use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample }) } ?: return null
            val turn = when (exif()?.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
                ExifInterface.ORIENTATION_ROTATE_90 -> 90f
                ExifInterface.ORIENTATION_ROTATE_180 -> 180f
                ExifInterface.ORIENTATION_ROTATE_270 -> 270f
                else -> 0f
            }
            val scale = (THUMB.toFloat() / max(decoded.width, decoded.height)).coerceAtMost(1f)
            if (turn == 0f && scale == 1f) return decoded
            val m = Matrix().apply {
                postScale(scale, scale)
                postRotate(turn)
            }
            return Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, m, true).also { if (it !== decoded) decoded.recycle() }
        }

        /**
         * A staged file's preview of [kind] from its own bytes at [source] (a `content:` URI on this
         * device: picked, taken or pasted); null when it has none. Blocking: off the main thread.
         */
        fun localPreview(resolver: ContentResolver, kind: String, source: String): Preview? {
            val uri = Uri.parse(source)
            return when (kind) {
                "image" -> thumbOf(resolver, source)?.let { Preview(ready(it)) }
                "video" -> resolver.openFileDescriptor(uri, "r")?.use { fd -> videoPreview { it.setDataSource(fd.fileDescriptor) } }
                "pdf" -> resolver.openFileDescriptor(uri, "r")?.use(::pdfPreview)
                "text" -> resolver.openInputStream(uri)?.use { textPreview(FileTexts.startOf(it)) }
                else -> null
            }
        }

        /** A key for [source] that doesn't name it (the PDF guard's, kept on disk). */
        internal fun digest(source: String): String =
            MessageDigest.getInstance("SHA-256").digest(source.toByteArray()).take(12).joinToString("") { "%02x".format(it) }

        private fun textPreview(t: String): Preview? =
            t.takeIf { it.isNotEmpty() }?.let { Preview(lines = it.lineSequence().take(TEXT_LINES).map { l -> l.take(TEXT_CHARS) }.toList()) }

        private fun videoPreview(file: File): Preview? = videoPreview { it.setDataSource(file.path) }

        private fun videoPreview(from: (MediaMetadataRetriever) -> Unit): Preview? {
            val r = MediaMetadataRetriever()
            try {
                from(r)
                val duration = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
                val frame = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                    r.getScaledFrameAtTime(0, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, THUMB, THUMB)
                } else {
                    r.getFrameAtTime(0)?.let { f ->
                        val s = (THUMB.toFloat() / max(f.width, f.height)).coerceAtMost(1f)
                        if (s == 1f) f else Bitmap.createScaledBitmap(f, (f.width * s).roundToInt().coerceAtLeast(1), (f.height * s).roundToInt().coerceAtLeast(1), true).also { f.recycle() }
                    }
                }
                if (frame == null && duration == null) return null
                return Preview(frame?.let(::ready), duration = duration)
            } finally {
                runCatching { r.release() }
            }
        }

        private fun pdfPreview(file: File): Preview? =
            ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use(::pdfPreview)

        /** Closes [fd] with the renderer. */
        private fun pdfPreview(fd: ParcelFileDescriptor): Preview? =
            PdfRenderer(fd).use { r ->
                if (r.pageCount < 1) return null
                val bitmap = r.openPage(0).use { page ->
                    val w = THUMB
                    val h = (w.toLong() * page.height / page.width.coerceAtLeast(1)).toInt().coerceIn(1, THUMB * 4)
                    Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).also { b ->
                        b.eraseColor(Color.WHITE)
                        page.render(b, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                    }
                }
                Preview(ready(bitmap), pages = r.pageCount)
            }
    }
}
