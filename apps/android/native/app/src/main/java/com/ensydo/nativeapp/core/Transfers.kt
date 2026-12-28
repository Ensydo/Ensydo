package com.ensydo.nativeapp.core

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.RandomAccessFile
import org.json.JSONObject

/** The network side of a transfer: a file streamed up as a request body, or an answer's body streamed into a file. */
interface TransferNet {
    /** Sends [file] as the body; [sent] gets the bytes sent so far. Throws IOException when nothing came back, [LocalFileException] when [file] couldn't be read. */
    fun upload(method: String, path: String, headers: List<Pair<String, String>>, file: File, sent: (Long, Long) -> Unit): HttpResponse

    /**
     * Requests [path] and streams a 2xx body into [file] (replacing it); otherwise returns the
     * error body and writes nothing. Throws IOException when there was no answer or it broke off,
     * [LocalFileException] when [file] couldn't be written.
     */
    fun download(path: String, headers: List<Pair<String, String>>, file: File): HttpResponse
}

/** The file on this device couldn't be read (an upload's) or written (a download's, a full disk): the network isn't to blame. */
class LocalFileException(cause: IOException) : IOException(cause)

/**
 * The shell's half of the attachment flows (crates/ensydo-core/src/features/files): the core's
 * `transfer` requests (`TransferOp`) carried out as it sent them, as streams, never a whole file
 * in memory. No logic: the core decides what to read, seal, send and keep.
 *
 * Names: a picked file is the `source` the app gave the core (a `content:` URI, read through
 * [open]); every other name is a file in [dir] (`<transfer>.sealed`, `<transfer>.plain`), and
 * `<id>.kept` the sealed copies in [kept], a cache the app may clear, and `<id>.local` a local
 * profile's attachments in [local], sealed, their only copy (kept out of the cache). Blocking:
 * call it on the driver's files thread, never the main one.
 */
class Transfers(
    private val dir: File,
    private val kept: File,
    private val net: TransferNet,
    /** A local profile's stored attachments, sealed (`<id>.local`): app files, not the cache. */
    private val local: File,
    /** Copies the server may not have any more ([heldOf]); they stand before [kept]'s. */
    private val held: File? = null,
    /** Opens a picked file (`content:` URI) for reading, or null when it's gone. */
    private val open: (String) -> InputStream?,
) {
    /** The picked files being read, by name: each one's reads come in order, so one stream serves them (several attach at once). */
    private val reading = HashMap<String, Reading>()

    /** The plaintext files written (an open's `.plain`) and not discarded by the core: gone with it ([close]). */
    private val plains = HashSet<String>()

    private class Reading(val name: String, val stream: InputStream, var at: Long)

    /** A `transfer` request's answer (`Answer`), with its bytes. [sent] gets an upload's network progress. */
    fun carryOut(effect: JSONObject, bytes: ByteArray, sent: (String, Long, Long) -> Unit = { _, _, _ -> }): Pair<String, ByteArray> =
        when (val op = effect.getString("op")) {
            "read" -> read(effect.getString("file"), effect.getLong("offset"), effect.getInt("len"))
            "append" -> {
                val at = effect.getJSONObject("bytes").getJSONArray("\$bytes")
                try {
                    effect.getString("file").let { if (it.endsWith(".plain")) plains.add(it) }
                    file(effect.getString("file")).let { f -> f.parentFile?.mkdirs(); f.appendBytes(bytes.copyOfRange(at.getInt(0), at.getInt(0) + at.getInt(1))) }
                    DONE to NONE
                } catch (e: IOException) {
                    failed("append: ${e::class.simpleName}") to NONE
                }
            }
            "upload" -> {
                val name = effect.getString("file")
                val f = file(name)
                if (!f.isFile) {
                    fileFailed("upload: no file") to NONE
                } else {
                    try {
                        val response = net.upload(effect.getString("method"), effect.getString("path"), headers(effect), f) { done, total ->
                            sent(name.substringBeforeLast('.'), done, total)
                        }
                        response(response)
                    } catch (e: LocalFileException) {
                        fileFailed("upload: ${e.cause?.let { it::class.simpleName }}") to NONE
                    } catch (e: IOException) {
                        failed("offline") to NONE
                    }
                }
            }
            "download" -> {
                val f = file(effect.getString("file"))
                try {
                    f.parentFile?.mkdirs()
                    response(net.download(effect.getString("path"), headers(effect), f))
                } catch (e: LocalFileException) {
                    fileFailed("download: ${e.cause?.let { it::class.simpleName }}") to NONE
                } catch (e: IOException) {
                    failed("offline") to NONE
                }
            }
            "discard" -> {
                val name = effect.getString("file")
                close(name)
                plains.remove(name)
                if (!isPicked(name)) file(name).delete()
                DONE to NONE
            }
            "keep" -> {
                val from = file(effect.getString("file"))
                val to = file(effect.getString("id") + ".kept")
                to.parentFile?.mkdirs()
                // A cache: when it can't be kept, nothing is, and that's fine.
                if (!from.renameTo(to)) from.delete()
                DONE to NONE
            }
            // A local profile's attachment: stored, its only copy (`TransferOp::Store`).
            "store" -> {
                val from = file(effect.getString("file"))
                val to = file(effect.getString("to"))
                try {
                    to.parentFile?.mkdirs()
                    // It's the only copy: on the disk before it's called stored.
                    FileOutputStream(from, true).use { it.fd.sync() }
                    if (!from.renameTo(to)) {
                        from.copyTo(to, overwrite = true)
                        FileOutputStream(to, true).use { it.fd.sync() }
                        from.delete()
                    }
                    // Stored is as far as a local profile's upload goes: its progress is full (the web's localFiles.put).
                    val name = effect.getString("file")
                    sent(name.substringBeforeLast('.'), to.length(), to.length())
                    DONE to NONE
                } catch (e: IOException) {
                    to.delete()
                    failed("store: ${e::class.simpleName}") to NONE
                }
            }
            "copy" -> {
                val to = file(effect.getString("to"))
                try {
                    to.parentFile?.mkdirs()
                    file(effect.getString("file")).copyTo(to, overwrite = true)
                    DONE to NONE
                } catch (e: IOException) {
                    to.delete()
                    failed("copy: ${e::class.simpleName}") to NONE
                }
            }
            else -> failed("unknown transfer op $op") to NONE
        }

    /**
     * Closes the streams of picked files still open, and deletes the plaintext written here and not
     * discarded: the core that asked for it is going, so a file it was still opening has no reader.
     */
    fun close() {
        plains.forEach { file(it).delete() }
        plains.clear()
        for (r in reading.values) runCatching { r.stream.close() }
        reading.clear()
    }

    private fun close(name: String) {
        reading.remove(name)?.let { runCatching { it.stream.close() } }
    }

    private fun read(name: String, offset: Long, len: Int): Pair<String, ByteArray> = try {
        val buf = ByteArray(len)
        val n = if (isPicked(name)) {
            val r = reading[name]?.takeIf { it.at == offset } ?: run {
                close(name)
                val stream = open(name) ?: throw IOException("gone")
                skipFully(stream, offset)
                Reading(name, stream, offset).also { reading[name] = it }
            }
            // At the end the stream closes: the core reads no further.
            r.stream.read(buf).coerceAtLeast(0).also { r.at += it; if (it == 0) close(name) }
        } else {
            RandomAccessFile(file(name), "r").use { f -> f.seek(offset); f.read(buf).coerceAtLeast(0) }
        }
        """{"answer":"chunk","bytes":{"${'$'}bytes":[0,$n]}}""" to buf.copyOf(n)
    } catch (e: IOException) {
        close(name)
        failed("read: ${e::class.simpleName}") to NONE
    }

    private fun skipFully(stream: InputStream, n: Long) {
        var left = n
        while (left > 0) {
            val s = stream.skip(left)
            if (s <= 0) {
                if (stream.read() < 0) throw IOException("short") else left--
            } else {
                left -= s
            }
        }
    }

    /** A name of the core's: a file in [dir] (or [kept], [local]), never a path out of them. */
    private fun file(name: String): File {
        require(isBare(name)) { "bad file name" }
        return File(
            when {
                name.endsWith(".kept") -> held?.takeIf { File(it, name).isFile } ?: kept
                name.endsWith(".local") -> local
                else -> dir
            },
            name,
        )
    }

    private fun headers(effect: JSONObject): List<Pair<String, String>> = effect.optJSONArray("headers")?.let { h ->
        (0 until h.length()).map { h.getJSONArray(it).let { p -> p.getString(0) to p.getString(1) } }
    } ?: emptyList()

    private fun response(r: HttpResponse) =
        """{"answer":"response","status":${r.status},"body":{"${'$'}bytes":[0,${r.body.size}]}}""" to r.body

    companion object {
        /** The app's temporaries' directory (the cache's `transfers/`; `res/xml/file_paths.xml` shares only it). */
        fun dirOf(context: android.content.Context) = File(context.applicationContext.cacheDir, "transfers")

        /** The sealed copies' directory (`<id>.kept`, the cache's `kept/`). */
        fun keptOf(context: android.content.Context) = File(context.applicationContext.cacheDir, "kept")

        /** This device's copy of an attachment the core named (`<id>.kept` in [keptOf], `<id>.local` in [localOf]). */
        fun copyOf(context: android.content.Context, name: String): File {
            require(isBare(name)) { "bad file name" }
            if (name.endsWith(".local")) return File(localOf(context), name)
            return File(heldOf(context), name).takeIf { it.isFile } ?: File(keptOf(context), name)
        }

        /**
         * The copies kept before a lapsed trial's files go from the server (`<id>.kept`, [hold]; the
         * Capacitor app's move here too): perhaps the last ones, so in the app's files, which the system never clears.
         */
        fun heldOf(context: android.content.Context) = File(context.applicationContext.filesDir, "held-files")

        /** A bare file name of the core's: not a picked file, not a path out of the directory. */
        internal fun isBare(name: String) = !isPicked(name) && name.isNotEmpty() && '/' !in name && '\\' !in name && name != "." && name != ".."

        private fun isPicked(name: String) = name.startsWith("content:") || name.startsWith("file:")

        /** A local profile's stored attachments: in the app's files, which the system never clears (deleted with the profile). */
        fun localOf(context: android.content.Context) = File(context.applicationContext.filesDir, "local-files")

        /**
         * The ids of the stored attachments (`<id>.local` in [local]): a local profile's, or a moved
         * one's still on their way into the account. Throws when they can't be listed (never taken
         * for none). Blocking.
         */
        fun storedIn(local: File): List<String> {
            if (!local.exists()) return emptyList()
            val names = local.list() ?: throw IOException("can't list the stored attachments")
            return names.filter { it.endsWith(LOCAL) }.map { it.removeSuffix(LOCAL) }
        }

        /**
         * The stored attachments [ids] are in the account: each becomes this device's kept copy (the
         * same sealed bytes), or goes when it can't be kept. Blocking.
         */
        fun storedToKept(local: File, kept: File, ids: List<String>) {
            kept.mkdirs()
            for (id in ids.filter { isBare(it) }) {
                val from = File(local, id + LOCAL)
                if (!from.renameTo(File(kept, "$id.kept"))) from.delete()
            }
        }

        /**
         * Before a lapsed trial's files go from the server: the copies [names] (`<id>.kept`) leave the
         * cache [kept] for [held], which the system never clears. How many are in neither, or couldn't
         * be moved. Blocking.
         */
        fun hold(kept: File, held: File, names: List<String>): Int {
            held.mkdirs()
            return names.count { !isBare(it) || !File(held, it).isFile && !File(kept, it).renameTo(File(held, it)) }
        }

        private const val LOCAL = ".local"

        /** The app's: temporaries in the cache's `transfers/`, kept sealed copies in `kept/`, a local profile's files in [localOf], picked files through the content resolver. */
        fun of(context: android.content.Context, net: TransferNet): Transfers {
            val app = context.applicationContext
            return Transfers(dirOf(app), keptOf(app), net, localOf(app), heldOf(app)) { uri ->
                app.contentResolver.openInputStream(android.net.Uri.parse(uri))
            }
        }

        private val NONE = ByteArray(0)
        private const val DONE = """{"answer":"done"}"""
        private fun failed(message: String) = JSONObject().put("answer", "failed").put("message", message).toString()
        private fun fileFailed(message: String) = JSONObject().put("answer", "fileFailed").put("message", message).toString()
    }
}
