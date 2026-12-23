package com.ensydo.nativeapp

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.util.concurrent.ConcurrentHashMap

/**
 * A pasted or dropped file's bytes, copied into the app's cache (`pasted/`) at once: the leave to
 * read the other app's URI ends with the drag, the keyboard's field or this activity, and a
 * comment's files are read only when it's sent. What's shared back ([share]) is then attached as a
 * picked file is, and the copy goes ([discard]) once it's no longer needed. Blocking: off the main thread.
 */
// @feature:attachments.add
class PastedCopies(
    private val resolver: ContentResolver,
    dirOf: () -> File,
    private val share: (File) -> Uri,
    private val now: () -> Long = System::currentTimeMillis,
    /** The largest file copied: the core's own limit for a file it keeps (`LOCAL_MAX_BYTES`, the web's `LOCAL_FILES`); a server's may be lower, which the core says. */
    private val max: Long = MAX_BYTES,
) {
    private val dir by lazy(dirOf)

    /** How a copy went. */
    sealed interface Copy {
        /** The app's copy, as shared. */
        data class Own(val uri: Uri) : Copy

        /** Bigger than [max]: not copied. */
        data object TooBig : Copy

        /** It couldn't be read. */
        data object Failed : Copy
    }

    /** Each copy's own folder, by its shared URI. */
    private val folders = ConcurrentHashMap<String, File>()

    /** The app's copy of [uri], under its own name; none when it's too big or can't be read. */
    fun copy(uri: Uri): Copy {
        // Said too big by its provider: not read at all.
        if (sizeOf(uri)?.let { it > max } == true) return Copy.TooBig
        var folder: File? = null
        return try {
            dir.mkdirs()
            sweep()
            val own = Files.createTempDirectory(dir.toPath(), "p").toFile().also { folder = it }
            val file = File(own, nameOf(uri))
            resolver.openInputStream(uri)!!.use { input -> file.outputStream().use { capped(input, it) } }
            share(file).also { folders[it.toString()] = own }.let(Copy::Own)
        } catch (_: TooBig) {
            folder?.deleteRecursively()
            Copy.TooBig
        } catch (_: Exception) {
            folder?.deleteRecursively()
            Copy.Failed
        }
    }

    /** Whether [uri] is one of these copies. */
    fun owns(uri: String) = folders.containsKey(uri)

    /** The copy shared as [uri] isn't needed any more (attached, sent, or taken off): it goes. Any other file stays. */
    fun discard(uri: String) {
        folders.remove(uri)?.deleteRecursively()
    }

    /** At start, and before a copy: earlier days' copies are long up (the app stopped before they went). */
    fun sweep() {
        dir.listFiles()?.filter { it.lastModified() < now() - DAY }?.forEach { it.deleteRecursively() }
    }

    /** Signed out: none any more. */
    fun forget() {
        folders.clear()
        dir.deleteRecursively()
    }

    /** Copies [input] to [output], up to [max] bytes (a provider may not say, or say wrong, how big it is). */
    private fun capped(input: java.io.InputStream, output: java.io.OutputStream) {
        val buffer = ByteArray(DEFAULT_BUFFER_SIZE * 8)
        var total = 0L
        while (true) {
            val n = input.read(buffer)
            if (n < 0) return
            total += n
            if (total > max) throw TooBig()
            output.write(buffer, 0, n)
        }
    }

    private class TooBig : IOException()

    /** Its provider's size for it; null when it doesn't say. */
    private fun sizeOf(uri: Uri): Long? = runCatching {
        resolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { c -> if (c.moveToFirst() && !c.isNull(0)) c.getLong(0) else null }
    }.getOrNull()

    /** Its provider's name for it, with its type's extension when it has none (the copy's type is read off it). */
    private fun nameOf(uri: Uri): String {
        val named = runCatching {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
        }.getOrNull()
        val name = (named ?: uri.lastPathSegment.orEmpty()).replace('/', '_').replace('\\', '_').takeLast(120)
            .takeUnless { it.isEmpty() || it == "." || it == ".." } ?: "file"
        val types = MimeTypeMap.getSingleton()
        if (types.getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) != null) return name
        val extension = resolver.getType(uri)?.let(types::getExtensionFromMimeType) ?: return name
        return "$name.$extension"
    }

    companion object {
        private const val DAY = 24 * 60 * 60 * 1000L

        /** The core's `LOCAL_MAX_BYTES` (crates/ensydo-core/src/features/files/mod.rs): 100 MiB. */
        const val MAX_BYTES = 100L * 1024 * 1024
    }
}
