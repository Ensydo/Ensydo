package com.ensydo.nativeapp.reading

import android.content.SharedPreferences
import android.graphics.Bitmap
import android.util.JsonReader
import android.util.JsonToken
import com.ensydo.nativeapp.CardAttachment
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import java.io.File
import java.io.InputStream
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * The attachments' own text, for search (the web's `attachment-text.ts`): the files a shown card
 * says are still unread (the core's `unread`: only where the user may write) are opened, read and
 * discarded here, and their text goes to the core, which keeps it with the task, encrypted like
 * the rest of it. Text files, drawings and, where the platform can ([PdfWords]), PDFs' text
 * layers; then the words in pictures and scanned pages ([PictureText]).
 *
 * Off the main thread, one download at a time (the user's own transfers keep a slot); each file once
 * per run. One that can't be fetched (offline) is tried again the next time its card shows. Pictures
 * take seconds each: they wait for one another, and nothing else waits for them.
 */
// @feature:attachments.text-search
class FileTexts(
    private val files: FilesHub,
    /** An opened file's name to its file; null when it isn't one. */
    private val resolve: (String) -> File?,
    /** Deletes an opened file. */
    private val discard: (String) -> Unit,
    /** Sends the core's `open`; false when no core took it. */
    private val open: (item: String, id: String, transfer: String) -> Boolean,
    /** Records what was read (`""`: nothing to find in it); [Words.whole]: nothing is left for OCR. */
    private val write: (item: String, id: String, words: Words) -> Unit,
    /** The files native code is reading, across runs. */
    private val trying: Trying,
    /** Stops the reading of pictures when too many of them break it. */
    private val brake: Brake,
    /** Whether the network costs by the byte: large files wait for another one. */
    private val metered: () -> Boolean,
    private val scope: CoroutineScope,
    private val io: CoroutineDispatcher = Dispatchers.IO,
    /** A PDF's text; null where the platform can't tell. */
    private val pdf: PdfReader? = PdfWords.reader(),
    /** The words in pictures; null: left to the user's other devices. */
    private val pictures: PictureText? = null,
    /** A picture's file as it's read; null when this phone can't show it. */
    private val picture: (File) -> Bitmap? = PictureText::picture,
) {
    private val asked = ConcurrentHashMap.newKeySet<String>()

    /** One file opened at a time. */
    private val lane = Mutex()

    /** One picture or scan read at a time: also what may touch [pictures]. */
    private val slow = Mutex()

    @Volatile
    private var idle: Job? = null

    @Volatile
    private var jobs: Job = SupervisorJob()

    /** Reads the unread ones of [shown], the files of [item] (a task or a comment) on screen. Cheap to call again. */
    fun read(item: String, shown: List<CardAttachment>) {
        for (f in shown) {
            val own = f.unread == "text"
            if (!own && (f.unread != "ocr" || pictures == null)) continue
            if ((f.kind == "pdf" && pdf == null) || !asked.add(f.id)) continue
            scope.launch(jobs + io) {
                // The card opens first.
                delay(SETTLE_MS)
                val end = if (own) lane.withLock { opened(item, f) { file -> own(item, f, file) } } else End.Pictures
                if (end == End.Later || (end == End.Pictures && !inPictures(item, f))) asked.remove(f.id)
            }
        }
    }

    /** The account goes: nothing of it is read any more. */
    fun reset() {
        jobs.cancel()
        jobs = SupervisorJob()
        asked.clear()
    }

    /** Reads [f]'s own text from [file]. */
    private suspend fun own(item: String, f: CardAttachment, file: File): End {
        // Not what its name says, or damaged: no text, and not tried again.
        val words = guarded(f, f.id) {
            when (f.kind) {
                "text" -> Words(startOf(file))
                "drawing" -> Words(drawingWords(file))
                "pdf" -> pdf?.words(file, null)
                else -> null
            }
        }
        // Searchable at once, whatever the scanned pages take.
        write(item, f.id, words ?: Words(""))
        return if (f.kind == "pdf" && words != null && !words.whole && pictures != null) End.Pictures else End.Done
    }

    /** Reads the words in [f]'s picture or scanned pages; false when it should be tried again later. */
    private suspend fun inPictures(item: String, f: CardAttachment): Boolean = slow.withLock {
        val reader = pictures ?: return true
        val key = "ocr:${f.id}"
        if (trying.count(key) >= TRIES || brake.stopped()) return true
        idle?.cancel()
        try {
            // Before the download, and nothing is noted as read where it can't run: another device may.
            if (!reader.start()) return true
            // Only the opening takes its turn: the file is this phone's own from then on.
            opened(item, f, lane) { file ->
                val watched = Watched(reader)
                // The platform's PDF parser draws the pages inside the app: noted before, for it may end it.
                if (f.kind == "pdf") brake.stuck(f.id)
                val words = try {
                    guarded(f, key) {
                        if (f.kind == "pdf") pdf?.words(file, watched)
                        else picture(file)?.let { p -> watched.read(p)?.let { Words(it, whole = true) } }
                    }
                } finally {
                    if (watched.lost) brake.stuck(f.id) else brake.unstuck(f.id)
                }
                // Not to the end (it took too long, this phone can't show the format): still unread, for
                // another device; a PDF with the pages there are.
                if (words != null) write(item, f.id, words)
                End.Done
            } != End.Later
        } finally {
            // The next picture may come soon: kept loaded for a while.
            idle = scope.launch(io) {
                delay(IDLE_MS)
                slow.withLock { reader.close() }
            }
        }
    }

    /**
     * Runs [read] on [f], noted under [key] while it runs where native code does the work; null when
     * it failed. A picture's reading that didn't come to its end stays noted, as a try ([TRIES]): else
     * its file would be fetched again in every run. One that's cancelled (the account goes) doesn't.
     */
    private suspend fun guarded(f: CardAttachment, key: String, read: suspend () -> Words?): Words? {
        val native = f.kind == "pdf" || f.kind == "image"
        if (native) trying.start(key)
        var again = false
        try {
            val words = read()
            currentCoroutineContext().ensureActive()
            again = key != f.id && words?.whole != true
            return words
        } catch (e: CancellationException) {
            throw e
        } catch (_: Throwable) {
            // Too large for the memory there is, too.
            again = key != f.id
            return null
        } finally {
            if (native && !again) trying.done(key)
        }
    }

    /** Opens [f] (in [turn]), gives its file to [read] and deletes it. */
    @OptIn(ExperimentalCoroutinesApi::class)
    private suspend fun opened(item: String, f: CardAttachment, turn: Mutex? = null, read: suspend (File) -> End): End {
        if (f.kind == "pdf" && trying.has(f.id)) return End.Done
        if ((f.size ?: 0) > METERED_MAX && metered()) return End.Later
        val transfer = files.transferName()
        val end = CompletableDeferred<FilesNote.Done>()
        // Nobody waits for it any more ([reset]): its plaintext goes.
        files.openQuietly(transfer) { e -> if (!end.complete(e)) e.file?.let(discard) }
        try {
            val open = suspend { if (open(item, f.id, transfer)) end.await() else null }
            val e = (if (turn == null) open() else turn.withLock { open() }) ?: return End.Later.also { files.dropQuiet(transfer) }
            val file = e.file?.takeIf { e.outcome == "opened" }?.let(resolve)?.takeIf { it.canRead() }
                ?: return if (e.code in GONE) End.Done else End.Later
            return read(file)
        } finally {
            end.cancel()
            if (!end.isCancelled) end.getCompleted().file?.let(discard)
        }
    }

    /** [reader], noting whether a reading didn't come to its end. */
    private class Watched(private val reader: PictureText) : PictureText by reader {
        var lost = false
            private set

        override suspend fun read(picture: Bitmap): String? = reader.read(picture).also { if (it == null) lost = true }
    }

    /** How a file's reading ended: [Later] couldn't be had now, [Pictures] has pages to read as pictures. */
    private enum class End { Done, Later, Pictures }

    /** What a file says; [whole] when OCR would find nothing more in it (a PDF without scanned pages). */
    class Words(val text: String, val whole: Boolean = false) {
        // Content: never in a log.
        override fun toString() = "Words"
    }

    /**
     * The files native code is reading (the platform's PDF parser, Tesseract), kept on the device: one
     * that ends the app stays noted here and isn't tried again each time its card opens.
     */
    class Trying(private val prefs: () -> SharedPreferences) {
        fun has(id: String) = prefs().contains(id)

        /** How often it was started and never done. */
        fun count(id: String): Int = when (val v = prefs().all[id]) {
            null -> 0
            is Int -> v
            // Noted by a version that only kept that it was.
            else -> 1
        }

        // On disk before the parser starts.
        fun start(id: String) {
            prefs().edit().putInt(id, count(id) + 1).commit()
        }

        fun done(id: String) = prefs().edit().remove(id).apply()
    }

    companion object {
        /** The most text the core keeps of a file (`ATTACHMENT_TEXT_FILE`, bytes): no need to read on. */
        const val ENOUGH = 24 * 1024

        /** The largest file fetched on a network that costs by the byte. */
        const val METERED_MAX = 5_000_000L

        /** The core's codes for a file no later try gets either. */
        private val GONE = setOf("corrupt", "not_found")

        internal const val SETTLE_MS = 1_000L

        /** How often the pictures of a file are tried that didn't come to their end: the app swiped away meanwhile, too slow, or nothing this phone can read. */
        internal const val TRIES = 2

        /** The web's `IDLE_MS`. */
        internal const val IDLE_MS = 30_000L

        /** The start of a text file (`textFileText`); "" for one that turns out binary. */
        internal fun startOf(file: File): String = file.inputStream().use { startOf(it) }

        /** The same from [input] (a staged file's own bytes), which the caller closes. */
        internal fun startOf(input: InputStream): String {
            val bytes = ByteArray(ENOUGH * 2)
            var n = 0
            input.let { s ->
                while (n < bytes.size) n += s.read(bytes, n, bytes.size - n).also { if (it < 0) return@let }
            }
            val text = String(bytes, 0, n.coerceAtLeast(0), Charsets.UTF_8).removePrefix("\uFEFF")
            // A character cut in half at the end of the slice goes.
            return if ('\u0000' in text) "" else text.trimEnd('\uFFFD')
        }

        /**
         * The words in a drawing, an Excalidraw scene (`drawingText`): its text elements, in the
         * order drawn, one per line, deleted ones left out. Streamed: a scene holds its pictures too.
         */
        internal fun drawingWords(file: File): String {
            val words = mutableListOf<String>()
            JsonReader(file.reader()).use { r ->
                r.beginObject()
                while (r.hasNext()) {
                    if (r.nextName() != "elements") {
                        r.skipValue()
                        continue
                    }
                    r.beginArray()
                    while (r.hasNext()) word(r)?.let(words::add)
                    r.endArray()
                }
            }
            return words.joinToString("\n")
        }

        /** The next element's text; null when it has none to find. */
        private fun word(r: JsonReader): String? {
            if (r.peek() != JsonToken.BEGIN_OBJECT) return null.also { r.skipValue() }
            var type: String? = null
            var text: String? = null
            var deleted = false
            r.beginObject()
            while (r.hasNext()) {
                val name = r.nextName()
                val next = r.peek()
                when {
                    name == "type" && next == JsonToken.STRING -> type = r.nextString()
                    name == "text" && next == JsonToken.STRING -> text = r.nextString()
                    name == "isDeleted" && next == JsonToken.BOOLEAN -> deleted = r.nextBoolean()
                    else -> r.skipValue()
                }
            }
            r.endObject()
            return text?.trim()?.takeIf { type == "text" && !deleted && it.isNotEmpty() }
        }
    }
}
