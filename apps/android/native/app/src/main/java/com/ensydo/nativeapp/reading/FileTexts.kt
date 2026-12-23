package com.ensydo.nativeapp.reading

import android.content.SharedPreferences
import android.util.JsonReader
import android.util.JsonToken
import com.ensydo.nativeapp.CardAttachment
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import java.io.File
import java.io.InputStream
import java.util.concurrent.ConcurrentHashMap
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
 * layers; pictures and scanned pages wait for a device with OCR.
 *
 * Off the main thread, one file at a time (the user's own transfers keep a slot); each file once
 * per run. One that can't be fetched (offline) is tried again the next time its card shows.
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
    /** The PDFs being parsed, across runs. */
    private val trying: Trying,
    /** Whether the network costs by the byte: large files wait for another one. */
    private val metered: () -> Boolean,
    private val scope: CoroutineScope,
    private val io: CoroutineDispatcher = Dispatchers.IO,
    /** A PDF's text; null where the platform can't tell. */
    private val pdf: ((File) -> Words)? = PdfWords.reader(),
) {
    private val asked = ConcurrentHashMap.newKeySet<String>()
    private val lane = Mutex()

    @Volatile
    private var jobs: Job = SupervisorJob()

    /** Reads the unread ones of [shown], the files of [item] (a task or a comment) on screen. Cheap to call again. */
    fun read(item: String, shown: List<CardAttachment>) {
        for (f in shown) {
            if (f.unread != "text" || (f.kind == "pdf" && pdf == null) || !asked.add(f.id)) continue
            scope.launch(jobs + io) {
                // The card opens first.
                delay(SETTLE_MS)
                lane.withLock {
                    if (!one(item, f)) asked.remove(f.id)
                }
            }
        }
    }

    /** The account goes: nothing of it is read any more. */
    fun reset() {
        jobs.cancel()
        jobs = SupervisorJob()
        asked.clear()
    }

    /** False when the file couldn't be had now, but may be later. */
    @OptIn(ExperimentalCoroutinesApi::class)
    private suspend fun one(item: String, f: CardAttachment): Boolean {
        if (f.kind == "pdf" && trying.has(f.id)) return true
        if ((f.size ?: 0) > METERED_MAX && metered()) return false
        val transfer = files.transferName()
        val end = CompletableDeferred<FilesNote.Done>()
        // Nobody waits for it any more ([reset]): its plaintext goes.
        files.openQuietly(transfer) { e -> if (!end.complete(e)) e.file?.let(discard) }
        try {
            if (!open(item, f.id, transfer)) {
                files.dropQuiet(transfer)
                return false
            }
            val e = end.await()
            val file = e.file?.takeIf { e.outcome == "opened" }?.let(resolve)?.takeIf { it.canRead() } ?: return e.code in GONE
            // Not what its name says, or damaged: no text, and not tried again.
            if (f.kind == "pdf") trying.start(f.id)
            val words = runCatching { wordsOf(f.kind, file) }.getOrDefault(Words(""))
            if (f.kind == "pdf") trying.done(f.id)
            currentCoroutineContext().ensureActive()
            write(item, f.id, words)
            return true
        } finally {
            end.cancel()
            if (!end.isCancelled) end.getCompleted().file?.let(discard)
        }
    }

    private fun wordsOf(kind: String, file: File): Words = when (kind) {
        "text" -> Words(startOf(file))
        "drawing" -> Words(drawingWords(file))
        "pdf" -> pdf?.invoke(file)
        else -> null
    } ?: Words("")

    /** What a file says; [whole] when OCR would find nothing more in it (a PDF without scanned pages). */
    class Words(val text: String, val whole: Boolean = false) {
        // Content: never in a log.
        override fun toString() = "Words"
    }

    /**
     * The PDFs being parsed, kept on the device: the platform's parser is native code, so a PDF that
     * ends the app stays noted here and isn't tried again each time its card opens.
     */
    class Trying(private val prefs: () -> SharedPreferences) {
        fun has(id: String) = prefs().contains(id)

        // On disk before the parser starts.
        fun start(id: String) {
            prefs().edit().putBoolean(id, true).commit()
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
