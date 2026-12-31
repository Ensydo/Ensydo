package com.ensydo.nativeapp

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import com.ensydo.nativeapp.capture.KeptShares
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.KeptFile
import com.ensydo.nativeapp.core.UndoToast
import com.ensydo.nativeapp.core.TakenFiles
import com.ensydo.nativeapp.core.Upload
import com.ensydo.nativeapp.core.attached
import com.ensydo.nativeapp.picture.PictureDoc
import com.ensydo.nativeapp.picture.PictureFormat
import com.ensydo.nativeapp.screens.settings.KeepAttach
import com.ensydo.nativeapp.screens.settings.KeepTakeout
import java.io.File
import java.io.InputStream
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * A task's attachment writes: the core's `files` events (crates/ensydo-core/src/features/files),
 * the web's `TaskAttachments.svelte`. The core seals, uploads and records; this only names what
 * was picked (its name, size and type from the content resolver, off the main thread) and sends
 * the event. Each takes the tap's time from the caller.
 */
class AttachActions(
    private val resolver: ContentResolver,
    private val files: FilesHub,
    private val scope: CoroutineScope,
    /** The photos and scans the app makes itself to attach. */
    private val taken: TakenFiles,
    /** A taken file as the app's FileProvider shares it (`content:`, which the camera app writes and the core reads). */
    private val share: (File) -> Uri,
    /** Keeps a copy of a file in Downloads as named (Android 10 on, no question asked); false when that failed. Blocking. */
    private val toDownloads: (file: File, name: String, mime: String) -> Boolean = { _, _, _ -> false },
    /** Copies a file to where the user picked (the system's "Save as", before Android 10); false when that failed. Blocking. */
    private val copyTo: (file: File, to: Uri) -> Boolean = { _, _ -> false },
    /** Waits until a core can take events (a capture's result may come in while the app is starting again); returns at once when it can. */
    private val ready: suspend () -> Unit = {},
    /** The files on new tasks' cards, attached once the task is added. */
    private val drafts: DraftFiles = DraftFiles(),
    /** Files picked or taken for a new task's card that has gone meanwhile (the app was made anew behind the camera): a task of their own in [account], never in another, so none is lost. */
    private val homeless: (account: String, files: List<DraftFile>, now: Long) -> Unit = { _, _, _ -> },
    /** The taken files' work, one at a time and in order, off the main thread. */
    private val io: CoroutineDispatcher = Dispatchers.IO.limitedParallelism(1),
    /** Files picked for a task's comment ([CommentFiles.itemOf]): they wait in its composer, with why some weren't taken (the core's code: `file_io`, `too_large`). */
    private val forComment: (task: String, files: List<PickedFile>, problem: String?) -> Unit = { _, _, _ -> },
    /** A pasted or dropped file's copy to attach; null: there's nothing to paste into (tests). */
    private val copies: PastedCopies? = null,
    /** The app's own files waiting in comments' composers, by path. */
    private val inComments: () -> Set<String> = { emptySet() },
    /** Signed out: comments' composers let go of what they hold. */
    private val forgetComments: () -> Unit = {},
    /** The new tasks' cards' previews: dropped with a file taken off, carried to its upload when its task is added. */
    private val previews: () -> StagedPreviews? = { null },
    /** The files picked and not attached yet, for the next start should the app end first; null: none noted (tests). */
    private val notes: PickedNotes? = null,
    /** Sends an event to the core; false when there's no core to take it (signed out, closing). */
    private val send: (() -> JSONObject) -> Boolean,
) {
    private val leave = FileLeave(resolver)

    // @feature:attachments.add
    /** Attaches the picked [uris] to [item] (a task or comment), in the order picked. */
    fun attach(item: String, uris: List<Uri>, now: Long) {
        if (uris.isEmpty()) return
        if (DraftFiles.isKey(item)) return stage(item, uris, now)
        scope.launch(Dispatchers.IO) { attachPicked(item, noted(item, uris), now) }
    }

    /** The [uris] picked for [item] (a task or comment) as noted for the next start; one that can't be read is left out, and its card says so. */
    private fun noted(item: String, uris: List<Uri>): List<PickedNote> = uris.mapNotNull { uri ->
        describe(uri)?.let { (name, size) -> PickedNote(item, uri.toString(), name, size, resolver.getType(uri).orEmpty()) }
            ?: null.also {
                // (A comment's composer says it itself.)
                if (CommentFiles.taskOf(item) == null) files.unreadable(item)
                copies?.discard(uri.toString())
            }
    }.also { notes?.add(it) }

    /** Sends the [picked] files' attaches to [item], in the order picked. */
    private fun attachPicked(item: String, picked: List<PickedNote>, now: Long) = picked.forEachIndexed { i, p -> attachPicked(item, p, now, i) }

    /** Sends one picked file's attach (the [i]th picked): its note goes with its end, or it's offered again ([over]). */
    private fun attachPicked(item: String, p: PickedNote, now: Long, i: Int, fromCard: Boolean = false, staged: String? = null) =
        sendAttach(item, Uri.parse(p.uri), p.name, p.size, p.kind, now, i, after = { over(item, p, it) }, fromCard = fromCard, staged = staged)

    /**
     * Picked file [p]'s attach to [item] has ended ([end]; null: no core took it). Attached, cancelled or refused, there's
     * nothing more to do for it. Otherwise it may work later (no network, a server that's away): its card offers it again.
     */
    private fun over(item: String, p: PickedNote, end: FilesNote.Done?) {
        if (end != null && (end.attached || end.code in REFUSED)) return letGo(p)
        files.keep(KeptFile(p.id, item, p.name, picked = p))
    }

    /** Picked file [p] is attached, or won't be: its note goes, and a pasted copy. Also when the app is closing: it would be offered again. */
    private fun letGo(p: PickedNote) {
        scope.launch(io + NonCancellable) {
            notes?.drop(listOf(p.id))
            copies?.discard(p.uri)
        }
    }

    // @feature:tasks.add-card-picks
    /** The picked [uris] go on the new task's card of [key]. */
    private fun stage(key: String, uris: List<Uri>, now: Long) {
        scope.launch(io) {
            val read = uris.mapNotNull { uri ->
                val (name, size) = describe(uri) ?: return@mapNotNull null.also { files.unreadable(key); copies?.discard(uri.toString()) }
                DraftFile(files.transferName(), uri, name, size, resolver.getType(uri).orEmpty(), lasting = leave.keep(uri))
            }
            if (read.isNotEmpty() && !drafts.add(key, read)) late(key, read, now)
        }
    }

    /** The taken [file] goes on the new task's card of [key]. */
    private fun stageTaken(key: String, file: File, now: Long) {
        val staged = listOf(staged(file) ?: return files.unreadable(key))
        if (!drafts.add(key, staged)) late(key, staged, now)
    }

    /** [staged] files that came once their card had closed: to its task, or away with it, as it closed. */
    private fun late(key: String, staged: List<DraftFile>, now: Long) {
        when (val how = drafts.closed(key)) {
            is DraftFiles.Closed.Adding -> scope.launch {
                val task = how.task.await()
                when {
                    task != null -> attachStaged(task, staged, now)
                    // The add failed, and its card's draft was kept ([NotAdded]): they go with it.
                    drafts.closed(key) is DraftFiles.Closed.Moved -> late(key, staged, now)
                    else -> rehome(key, staged, now)
                }
            }
            is DraftFiles.Closed.Moved -> if (!drafts.add(how.to, staged)) late(how.to, staged, now)
            DraftFiles.Closed.ThrownAway -> staged.forEach(::discardStaged)
            // Gone, or an earlier run's: the app was made anew behind the camera.
            DraftFiles.Closed.Gone, null -> rehome(key, staged, now)
        }
    }

    /** The taken [file] as a new task's card holds it; null when it can't be shared. */
    private fun staged(file: File): DraftFile? =
        runCatching { share(file) }.getOrNull()?.let { DraftFile(files.transferName(), it, file.name, file.length(), mimeOf(file.name), file.path) }

    /** Done once the start's [sweep] is. */
    private val swept = CompletableDeferred<Unit>()

    /** The taken files on their way to a task of their own: each once, though the start's sweep finds them too. */
    private val homing = ConcurrentHashMap.newKeySet<String>()

    /** The uploads of new tasks' files: their card has closed, so a failure is said in a toast ([stagedFailed]). */
    private val fromCards = ConcurrentHashMap.newKeySet<String>()

    /** The [staged] files of a new task's card attach to it, now added as [task], in the order picked. */
    fun attachStaged(task: String, staged: List<DraftFile>, now: Long) {
        scope.launch(io) {
            val picked = staged.filter { it.path?.let(taken::own) == null }.associate { it.id to PickedNote(task, it.uri.toString(), it.name, it.size, it.type) }
            notes?.add(picked.values.toList())
            staged.forEachIndexed { i, f ->
                val file = f.path?.let(taken::own)
                if (file != null) {
                    taken.assign(file, task)
                    attachTaken(task, file, now, i, fromCard = true, staged = f.id)
                } else {
                    attachPicked(task, picked.getValue(f.id), now, i, fromCard = true, staged = f.id)
                }
            }
        }
    }

    // @feature:capture.share-target
    /**
     * The [kept] files of a share attach to its [task]: from here on kept as taken ones, until each is attached; [done]
     * once they're ours. After the start's [sweep], which would take them for ones an earlier run left. [gone]: there
     * was a log-out since, so nothing of them stays (the kept share's own folder goes with the log-out).
     */
    fun attachKept(task: String, kept: List<KeptShares.KeptFile>, now: Long, gone: () -> Boolean, done: () -> Unit) {
        scope.launch(io) {
            swept.await()
            if (gone()) return@launch
            // (One already handed on, before the app ended, is on its task's card.)
            val own = kept.filter { it.file.isFile }.map { taken.adopt(it.file, it.name, task) }
            // Logged out while they moved: the log-out may have cleared the taken ones before.
            if (gone()) return@launch own.filterNotNull().forEach(taken::discard)
            // One that couldn't be moved stays with its share, for the next start.
            if (null in own) files.unreadable(task) else done()
            own.forEachIndexed { i, file -> if (file != null) attachTaken(task, file, now, i) }
        }
    }

    // @feature:import.google-keep
    /**
     * The [all] pictures and files of an import go on their notes: each is first kept on this device as a taken one
     * ([open] reads it by its place in the import; [kept] tells how many are), then they go up behind, one at a time.
     * Returns how many couldn't be kept. One whose upload fails stays, as a photo's does, and goes up after a later
     * sync ([sendImported]). One that waits here from an import before isn't brought twice. Signed out meanwhile
     * ([left]), it stops: nothing of it stays here.
     */
    suspend fun attachImported(all: List<KeepAttach>, open: (String) -> InputStream, kept: (Int) -> Unit): Int {
        val account = left.get()
        // After the start's sweep, which would take them for ones an earlier run left.
        swept.await()
        val waiting = withContext(io) { taken.leftovers().mapNotNullTo(HashSet()) { (file, item) -> taken.imported(file)?.let { item to it.addedAt } } }
        var failed = 0
        val own = all.mapIndexedNotNull { i, f ->
            if (left.get() != account) return all.size - i + failed
            val file = if (!waiting.add(f.item to f.addedAt)) null else withContext(io) {
                val from = TakenFiles.Imported(f.addedAt, f.kind)
                if (taken.fits(KeepTakeout.MAX_FILE)) taken.copy(f.name, f.item, imported = from) { open(f.entry) } else null
            }.also { if (it != null && left.get() != account) withContext(io) { taken.discard(it) } }.also { if (it == null) failed++ }
            kept(i + 1)
            file?.let { f.item to it }
        }
        scope.launch(io) { importing.withLock { own.forEach { (item, file) -> attachImported(item, file) } } }
        return failed
    }

    /** How often an account has left this device: an import that began before stops. */
    private val left = AtomicInteger()

    /** Only one of an import's files goes up at a time. */
    private val importing = Mutex()

    /** How often each of an import's files was sent again by itself, by path. */
    private val sentAgain = ConcurrentHashMap<String, Int>()

    /** Attaches an import's kept [file] to [item], and waits for the end; false when it's kept for later. */
    private suspend fun attachImported(item: String, file: File): Boolean {
        // (Gone: signed out meanwhile.)
        if (!file.isFile) return true
        ready()
        val over = CompletableDeferred<Unit>()
        attachTaken(item, file, System.currentTimeMillis()) { over.complete(Unit) }
        over.await()
        return files.kept.value.none { it.path == file.path }
    }

    /**
     * After a sync, or at the start: the files an import brought that didn't go up go now, one at a time, until one
     * fails again. One that failed [TRIES] times waits for a tap on its card, as does one the server refused.
     */
    fun sendImported() {
        if (files.kept.value.none { it.imported }) return
        scope.launch(io) {
            if (!importing.tryLock()) return@launch
            try {
                for (k in files.kept.value.filter { it.imported }) {
                    if (sentAgain.merge(k.path, 1, Int::plus)!! > TRIES) continue
                    val file = taken.own((files.claim(k.path) ?: continue).path) ?: continue
                    if (!attachImported(k.item, file)) break
                }
            } finally {
                importing.unlock()
            }
        }
    }

    /** The toast for a new task's file that didn't attach ([e]: an attach's end), as the web warns (`#attach`); null for any other end. */
    fun stagedFailed(e: FilesNote.Done): UndoToast? {
        if (e.call != "attach" || e.transfer == null || !fromCards.remove(e.transfer) || e.outcome != "failed" || e.code == "cancelled") return null
        return UndoToast(undo = toasts.incrementAndGet(), kind = "attachFailed", count = 1, call = "files", item = e.item.orEmpty(), code = e.code.orEmpty(), note = true)
    }

    /** File [id]'s ✕ on the new task's card of [key]: a photo or scan taken for it is deleted. */
    fun unstage(key: String, id: String) {
        drafts.remove(key, id)?.let(::discardStaged)
    }

    /** The new task's card of [key] was thrown away, with the photos and scans taken for it. */
    fun throwAway(key: String) = drafts.close(key, DraftFiles.Closed.ThrownAway).forEach(::discardStaged)

    /** The new task's card of [key] has gone, neither added nor thrown away (the app's screen was made anew): its files get a task of their own. */
    fun letGo(key: String, now: Long) = rehome(key, drafts.close(key, DraftFiles.Closed.Gone), now)

    /** The [staged] files of [key]'s card, whose task wasn't added, get a task of their own, in the account the card was opened in. */
    fun rehome(key: String, staged: List<DraftFile>, now: Long) {
        // Their card is gone: so are its previews.
        staged.forEach { previews()?.dropStaged(it.id) }
        val mine = staged.filter { it.path == null || homing.add(it.path) }
        if (mine.isNotEmpty()) homeless(DraftFiles.accountOf(key), mine, now)
    }

    private fun discardStaged(f: DraftFile) {
        previews()?.dropStaged(f.id)
        val path = f.path ?: return discardPasted(listOf(f.uri.toString()))
        scope.launch(io) { taken.own(path)?.let(taken::discard) }
    }

    // @feature:attachments.camera-scan
    /**
     * The camera, the scanner or a picker starts for [item] ([kind]); for the camera, the new file
     * it writes the photo into ("Photo 2026-10-29 14.05.jpg"): its URI, or null when it can't be made.
     * Kept on disk, so the result reaches [item] after the activity or the process was made anew.
     * For the others, [Uri.EMPTY] once noted; null when it couldn't be noted (don't start it then).
     */
    suspend fun expect(item: String, kind: TakenFiles.Pending.Kind, now: Long): Uri? = withContext(io) {
        if (kind != TakenFiles.Pending.Kind.Photo) {
            // Not noted: the result couldn't find its task, so the picker or the scanner doesn't start.
            return@withContext if (runCatching { taken.expect(TakenFiles.Pending(kind, item)) }.isSuccess) Uri.EMPTY else null
        }
        val file = taken.create(TakenFiles.photoName(now), item) ?: return@withContext null
        runCatching {
            val uri = share(file)
            taken.expect(TakenFiles.Pending(kind, item, file.path))
            uri
        }.getOrElse { taken.discard(file); null }
    }

    /**
     * The camera app is back: the photo it wrote ([expect]'s file) attaches to the task it was
     * taken for. A photo said taken but empty says so on the card; one left without a photo goes.
     */
    fun photoTaken(ok: Boolean, now: Long) {
        scope.launch(io) {
            val pending = taken.taken(TakenFiles.Pending.Kind.Photo) ?: return@launch
            val file = pending.path?.let(taken::own) ?: return@launch
            ready()
            when {
                // Even when the camera app says it was left: a photo it wrote is the only copy.
                file.length() > 0 -> attachTaken(pending.item, file, now)
                ok -> cameraFailed(pending.item, file)
                // Left without a photo: nothing to say.
                else -> taken.discard(file)
            }
        }
    }

    /** No file could be made for the camera app to write into (a full disk): it doesn't start, and [item]'s card says so. */
    fun photoFileFailed(item: String) = files.takeFailed(item, FilesHub.CAMERA_FAILED)

    /** The camera app didn't start: [expect]'s file, empty, goes and the card says so. */
    fun cameraFailed() {
        scope.launch(io) {
            val pending = taken.taken(TakenFiles.Pending.Kind.Photo) ?: return@launch
            cameraFailed(pending.item, pending.path?.let(taken::own))
        }
    }

    /** No photo: [file] (empty) goes and [item]'s card says so. */
    private fun cameraFailed(item: String, file: File?) {
        file?.takeIf { it.length() == 0L }?.let(taken::discard)
        files.takeFailed(item, FilesHub.CAMERA_FAILED)
    }

    /** The scanner's document ([pdf], in its own cache) attaches to the task it was started for as "Scan 2026-10-29 14.05.pdf", as the Capacitor app's does. */
    fun scanned(pdf: Uri, now: Long) {
        scope.launch(io) {
            val item = taken.taken(TakenFiles.Pending.Kind.Scan)?.item ?: return@launch
            val file = taken.copy(TakenFiles.scanName(now), item) { resolver.openInputStream(pdf) }
            if (file == null) return@launch files.unreadable(item)
            // The scanner's own copy: ours now.
            if (pdf.scheme == "file") pdf.path?.let { runCatching { File(it).delete() } }
            ready()
            attachTaken(item, file, now)
        }
    }

    /** The document scanner didn't start or failed: the card it was started from says so (the web's attach_scan_failed). */
    fun scanFailed() {
        scope.launch(io) { taken.taken(TakenFiles.Pending.Kind.Scan)?.let { files.takeFailed(it.item, FilesHub.SCAN_FAILED) } }
    }

    /** The scanner couldn't start for [item] (its start couldn't be noted): the card says so. */
    fun scanFailedFor(item: String) = files.takeFailed(item, FilesHub.SCAN_FAILED)

    /** A picker couldn't start for [item] (its start couldn't be noted): the card says so, as for files it couldn't read. */
    fun unreadable(item: String) = files.unreadable(item)

    /** The scanner was left without a scan: nothing to say. */
    fun scanLeft() {
        scope.launch(io) { taken.taken(TakenFiles.Pending.Kind.Scan) }
    }

    // @feature:attachments.add
    /** The Photo Picker ([photos]) or Files gave [uris]: they attach to the task they were picked for. */
    fun picked(photos: Boolean, uris: List<Uri>, now: Long) {
        scope.launch(io) {
            val kind = if (photos) TakenFiles.Pending.Kind.Photos else TakenFiles.Pending.Kind.Files
            val item = taken.taken(kind)?.item ?: return@launch
            if (uris.isEmpty()) return@launch
            give(item, uris, uris.size, now)
        }
    }

    // @feature:attachments.add
    /**
     * [uris] were pasted or dropped onto [item] (a task, a comment's composer or a new task's card):
     * each is copied while it can still be read ([done] then gives that leave back), and the copies
     * go where picked files do.
     */
    fun pasted(item: String, uris: List<Uri>, now: Long, done: () -> Unit = {}) {
        scope.launch(io) {
            val made = try {
                uris.map { copies?.copy(it) ?: PastedCopies.Copy.Failed }
            } finally {
                done()
            }
            val own = made.mapNotNull { (it as? PastedCopies.Copy.Own)?.uri }
            val tooBig = PastedCopies.Copy.TooBig in made
            // (A comment's composer says so with its files.)
            if (CommentFiles.taskOf(item) == null) {
                if (tooBig) files.takeFailed(item, TOO_LARGE)
                if (PastedCopies.Copy.Failed in made) files.unreadable(item)
            }
            give(item, own, uris.size, now, if (tooBig) TOO_LARGE else null)
        }
    }

    /** The pasted copies shared as [uris] aren't needed any more (attached, sent with a comment, or taken off): they go. Any other file stays. */
    fun discardPasted(uris: List<String>) {
        val copies = copies ?: return
        if (uris.any(copies::owns)) scope.launch(io) { uris.forEach(copies::discard) }
    }

    /** [uris], of [asked] files, are for [item]; [problem]: why some weren't taken, when it isn't that they couldn't be read. */
    private suspend fun give(item: String, uris: List<Uri>, asked: Int, now: Long, problem: String? = null) {
        // @feature:comments.add
        // For a comment: they wait in its composer until it's sent.
        CommentFiles.taskOf(item)?.let { task ->
            val picked = noted(item, uris).map(::forComposer)
            return forComment(task, picked, problem ?: "file_io".takeIf { picked.size < asked })
        }
        if (DraftFiles.isKey(item)) {
            ready()
            return attach(item, uris, now)
        }
        // Noted before the wait for the unlock: the app may end behind the lock.
        val picked = noted(item, uris)
        ready()
        scope.launch(Dispatchers.IO) { attachPicked(item, picked, now) }
    }

    // @feature:comments.add
    /** Picked file [p] as a comment's composer holds it. */
    private fun forComposer(p: PickedNote) = PickedFile(p.uri, p.name, p.size, p.kind, note = p.id.takeIf { notes != null })

    /** A comment's [picked] files have gone (sent with it, or taken off): so do their notes. */
    fun dropNotes(picked: List<PickedFile>) {
        val ids = picked.mapNotNull { it.note }
        if (ids.isNotEmpty()) scope.launch(io + NonCancellable) { notes?.drop(ids) }
    }

    /**
     * At start: deletes the taken folders left from an earlier run that hold nothing, and offers
     * the photos, scans and picked files that never got attached again on their task's card ([FilesHub.kept]).
     */
    fun sweep(now: Long): Job {
        return scope.launch(io) {
            // @feature:attachments.edit-picture
            // Pictures left in the editor, or while they were saved: written first, so they're offered with the others.
            pictures.resume()
            taken.sweep(now - DAY)
            // Pasted copies an earlier run left (it stopped before they went).
            copies?.let { runCatching { it.sweep() } }
            // Not the photo the camera app may still be writing for a capture under way.
            val writing = taken.pending()?.path
            // Taken for a new task that was never added: a task for each card's (one of this run sees to its own).
            val cards = LinkedHashMap<String, MutableList<DraftFile>>()
            taken.leftovers(except = writing).forEach { (file, item) ->
                when {
                    // Opened from its card before this ran, and being drawn on.
                    drawings.has(file) -> Unit
                    // Waiting in a comment's composer already.
                    file.path in inComments() -> Unit
                    // @feature:comments.add
                    CommentFiles.taskOf(item) != null -> attachTaken(item, file, now)
                    !DraftFiles.isKey(item) -> files.keep(KeptFile(file.path, item, file.name, imported = taken.imported(file) != null))
                    !drafts.knows(item) -> staged(file)?.let { cards.getOrPut(item, ::mutableListOf).add(it) }
                }
            }
            cards.forEach { (key, left) -> rehome(key, left, now) }
            // @feature:attachments.add
            // The files picked and not attached when the app ended: on their task's card, or in its comment's composer.
            notes?.left().orEmpty().forEach { p ->
                val task = CommentFiles.taskOf(p.item)
                if (task != null) forComment(task, listOf(forComposer(p)), null) else files.keep(KeptFile(p.id, p.item, p.name, picked = p))
            }
        }.also {
            it.invokeOnCompletion {
                swept.complete(Unit)
                sendImported()
            }
        }
    }

    /**
     * Whether a photo or scan taken here, or a file picked for a task, isn't attached yet (its upload failed, or
     * never ran: a local profile has no server), the capture under way's included. Off the main thread.
     */
    fun unsent(): Boolean = taken.leftovers().isNotEmpty() || taken.unfinished().isNotEmpty() || notes?.anyForTask() == true

    /** The account's data was set aside, its kept files with it: nothing of them is offered to the next one here. */
    fun setAside() {
        left.incrementAndGet()
        files.kept.value.forEach { files.unkeep(it.path) }
        forgetComments()
    }

    /**
     * Signed out: the photos and scans kept on this device go (their task was the signed-out
     * account's), and so does a capture under way; the cards offer none of them any more.
     */
    fun forget() {
        left.incrementAndGet()
        files.kept.value.forEach { files.unkeep(it.path) }
        drafts.forget()
        letGoStagedEdits()
        scope.launch(io) {
            copies?.forget()
            drawings.forget()
            pictures.forget()
            taken.forget()
            notes?.forget()
            leave.release(leave.held())
            // What a drawing closed by this kept meanwhile.
            files.kept.value.forEach { files.unkeep(it.path) }
            forgetComments()
        }
    }

    // @feature:attachments.camera-scan
    /** Tries the kept file at [path] again ([FilesHub.kept]); once it's attached, it's deleted. A second tap while it uploads does nothing. [to]: what it's attached to, when its task has another ID by now. */
    fun retry(path: String, now: Long, to: String? = null) {
        // Claimed at once, on the tap's thread: only one upload of it at a time.
        val kept = files.claim(path) ?: return
        scope.launch(io) {
            // @feature:attachments.add
            // The person's own file: one that has gone meanwhile fails, and its card says so.
            kept.picked?.let {
                ready()
                return@launch attachPicked(to ?: kept.item, it, now, 0)
            }
            val file = taken.own(kept.path)?.takeIf { it.isFile } ?: return@launch
            ready()
            attachTaken(to ?: kept.item, file, now)
        }
    }

    /** Deletes the kept file at [path] without uploading it (the card's Discard, once confirmed); of a picked one only its note. */
    fun discard(path: String) {
        val kept = files.claim(path) ?: return
        kept.picked?.let { return letGo(it) }
        scope.launch(io) { taken.own(kept.path)?.let(taken::discard) }
    }

    /** Keeps a copy of the kept file at [path] in Downloads (Android 10 on); it stays kept until its upload succeeds. */
    fun save(path: String) {
        scope.launch(io) {
            val file = taken.own(path)?.takeIf { it.isFile } ?: return@launch files.keptSaved(path, false)
            files.keptSaved(path, runCatching { toDownloads(file, file.name, mimeOf(file.name)) }.getOrDefault(false))
        }
    }

    /** The kept file a "Save as" was started for ([AttachLaunchers.save], before Android 10); here so it outlives a rotation. */
    @Volatile
    var savingAs: String? = null

    /** Saving the kept file at [path] couldn't start: its card says so. */
    fun saveFailed(path: String) = files.keptSaved(path, false)

    /** Copies the kept file at [path] to [to], where the user picked with the system's "Save as" (before Android 10). */
    fun saveTo(path: String, to: Uri) {
        scope.launch(io) {
            val file = taken.own(path)?.takeIf { it.isFile } ?: return@launch files.keptSaved(path, false)
            files.keptSaved(path, runCatching { copyTo(file, to) }.getOrDefault(false))
        }
    }

    /**
     * A taken file: attached as a picked one, deleted only once it's attached. When it isn't (the
     * upload failed, there's no server or no core) it's kept, and its card offers to try again.
     */
    private fun attachTaken(item: String, file: File, now: Long, i: Int = 0, fromCard: Boolean = false, staged: String? = null, over: () -> Unit = {}) {
        if (DraftFiles.isKey(item)) return stageTaken(item, file, now)
        CommentFiles.taskOf(item)?.let { task -> return takenForComment(task, file) }
        val edited = taken.replaces(file)
        // @feature:attachments.drawing
        val drawing = edited?.takeIf { it.type == DRAWING_TYPE }?.let { drawings.sent(item, it.id, file) }
        // Not a file that's gone meanwhile (discarded): no row for it; nor a drawing with a newer version.
        // @feature:import.google-keep
        val import = taken.imported(file)
        fun keep(again: Boolean = false) {
            if (drawing?.old == true) taken.discard(file) else if (file.isFile) files.keep(KeptFile(file.path, item, file.name, imported = again && import != null))
        }
        val uri = runCatching { share(file) }.getOrNull()
        if (uri == null) {
            scope.launch(io) { keep() }
            staged?.let { previews()?.dropStaged(it) }
            drawing?.let { drawings.ended(it, null) }
            files.unreadable(item)
            return over()
        }
        val size = file.length()
        // @feature:attachments.edit-picture
        val kind = edited?.type ?: import?.kind?.ifEmpty { null } ?: mimeOf(file.name)
        sendAttach(item, uri, file.name, size, kind, now, i, fromCard = fromCard, edited = edited, staged = staged, import = import, after = { end ->
            val attached = end?.takeIf { it.attached }
            // (Its file first: whoever waits for the end finds it gone or kept.)
            scope.launch(io) { if (attached != null) taken.discard(file) else keep(again = end?.code !in REFUSED) }.invokeOnCompletion { over() }
            drawing?.let { drawings.ended(it, attached?.id) }
        })
    }

    // @feature:comments.add
    /**
     * A photo or scan taken from a comment's paperclip waits in [task]'s composer like a picked
     * file (the web's `addFiles`), its [PickedFile.path] kept until the comment is written or it's
     * taken off ([discardTaken]); left over at a new start, it's in the composer again ([sweep]).
     */
    private fun takenForComment(task: String, file: File) {
        // Not shareable: it never could be sent, so it doesn't come back at every start.
        val uri = runCatching { share(file) }.getOrNull() ?: return forComment(task, emptyList(), "file_io").also { taken.discard(file) }
        forComment(task, listOf(PickedFile(uri.toString(), file.name, file.length(), mimeOf(file.name), file.path)), null)
        if (file.path in inComments()) return
        // Not taken, the comment is just being sent: offered on the task's card.
        taken.assign(file, task)
        files.keep(KeptFile(file.path, task, file.name))
    }

    /** A comment's [picked] files have gone (sent with it, or taken off): the photos and scans taken for them are deleted. */
    fun discardTaken(picked: List<PickedFile>) {
        val paths = picked.mapNotNull { it.path }
        if (paths.isNotEmpty()) scope.launch(io) { paths.forEach { p -> taken.own(p)?.let(taken::discard) } }
    }

    /** Sends a file's attach (the [i]th picked at [now]); [after] runs once it has ended (with its end), or when no core took it (null). */
    private fun sendAttach(item: String, uri: Uri, name: String, size: Long, kind: String, now: Long, i: Int, after: (FilesNote.Done?) -> Unit, fromCard: Boolean = false, edited: TakenFiles.Replaces? = null, staged: String? = null, import: TakenFiles.Imported? = null) {
        val transfer = files.transferName()
        // @feature:tasks.add-card-picks
        // A new task's file ([staged] on its card): its card's preview is its upload's from the first frame.
        if (staged != null) previews()?.carry(staged, transfer)
        if (edited?.type == DRAWING_TYPE) drawn.add(transfer)
        files.whenOver(transfer, after)
        if (fromCard) fromCards.add(transfer)
        // Its placeholder at once: uploads finish in any order, the files keep the order they were picked in.
        // A picture shows as itself while it goes up.
        files.started(Upload(transfer, item, name, source = uri.toString().takeIf { kind.startsWith("image/") && kind != "image/svg+xml" }))
        val sent = send {
            // An edited picture takes its original's place (and its time); the core removes the original once it's there.
            (if (edited != null) event("replace").put("id", edited.id) else event("attach").put("addedAt", import?.addedAt ?: Instant.ofEpochMilli(now + i).toString()).apply { if (import != null) put("once", true) })
                .put("now", now).put("item", item).put("transfer", transfer)
                .put("source", uri.toString()).put("size", size).put("name", name).put("kind", kind)
        }
        // No core took it: no end will come for its placeholder.
        if (!sent) {
            files.dropped(transfer)
            if (staged != null) previews()?.dropComing(transfer)
        }
    }

    // @feature:attachments.edit-picture
    /**
     * Saves picture [v] with the edits of [doc] (the web's `editAttached`): the edited copy, at full
     * size, takes the original's place (the core's `replace`: the original goes only once the copy is
     * there). When its upload fails, the original stays and the copy is kept like a photo
     * ([FilesHub.kept]). [done] once [v]'s file is no longer needed; [draft]: what the editor kept of it.
     */
    fun attachEdited(v: Viewing.Image, doc: PictureDoc, now: Long, done: () -> Unit, draft: PictureDraft = PictureDraft(v)) {
        val out = PictureFormat.output(v.mime, v.name)
        // Its placeholder at once: a big photo takes a moment to write.
        val making = files.transferName()
        files.started(Upload(making, v.item, out.name))
        scope.launch(io) {
            val file = try {
                pictures.finish(draft, doc)
            } finally {
                done()
            }
            if (file != null) attachTaken(v.item, file, now)
            files.dropped(making)
            if (file == null) {
                pictures.discard(draft)
                files.takeFailed(v.item, FilesHub.EDIT_FAILED)
            }
        }
    }

    // @feature:attachments.edit-picture
    /** Writes staged file [id] of the new task's card of [key] to [to] (to open it); false when it can't be read. Blocking. */
    fun readStaged(key: String, id: String, to: File): Boolean {
        val f = drafts.file(key, id) ?: return false
        val from = resolver.openInputStream(f.uri) ?: return false
        from.use { i -> to.outputStream().use { i.copyTo(it) } }
        return true
    }

    /** An edit of a new task's card's picture: its original's opened copy is held until the toast's Undo can't put it back any more ([toastIs]). */
    private class StagedEdit(val key: String, val edited: String, val original: File, val name: String, val type: String, val release: () -> Unit) {
        /** Its toast has been up. */
        @Volatile
        var shown = false
    }

    /** The edits whose Undo may still come, by their toast. */
    private val stagedEdits = ConcurrentHashMap<Long, StagedEdit>()

    /** How often the held originals were let go ([letGoStagedEdits]): an edit saved across that keeps no Undo. */
    private val stagedLets = java.util.concurrent.atomic.AtomicInteger()

    // @feature:attachments.edit-picture
    /**
     * The edited picture [v] of a new task's card (its item is the card's key) takes the place of
     * its original there, and is what the task is added with (the web's `editDraft`). [toast]
     * gets its "Picture edited" with Undo, which puts the original back from the opened copy that
     * [v] holds until [done]; a picture that can't be written says so on the card.
     */
    fun editStaged(v: Viewing.Image, doc: PictureDoc, done: () -> Unit, draft: PictureDraft = PictureDraft(v), toast: (UndoToast) -> Unit) {
        val key = v.item
        val lets = stagedLets.get()
        scope.launch(io) {
            val file = pictures.finish(draft, doc)
            val now = file?.let(::staged)
            if (now == null) {
                if (file != null) taken.discard(file) else pictures.discard(draft)
                done()
                return@launch files.takeFailed(key, FilesHub.EDIT_FAILED)
            }
            // Its card closed meanwhile: neither of them changes.
            val old = drafts.replace(key, v.id, now)
            if (old == null) {
                discardStaged(now)
                return@launch done()
            }
            discardStaged(old)
            val t = UndoToast(undo = toasts.incrementAndGet(), kind = "pictureEdited", count = 1, call = STAGED_EDIT, item = key, attachment = old.id, instead = now.id)
            stagedEdits[t.undo] = StagedEdit(key, now.id, v.file, v.name, old.type, done)
            // Locked while it was written (checked once it's held, so a lock now lets it go either way): it stays
            // edited, without an Undo that would keep the original over the lock.
            if (stagedLets.get() != lets) return@launch stagedEdits.remove(t.undo)?.release?.invoke() ?: Unit
            toast(t)
        }
    }

    // @feature:attachments.edit-picture
    /** [t]'s Undo: the original of an edited picture of a new task's card goes back in its place. */
    fun undoStagedEdit(t: UndoToast) {
        val e = stagedEdits.remove(t.undo) ?: return
        scope.launch(io) {
            try {
                val file = taken.copy(bare(e.name).ifEmpty { "picture" }, e.key) { e.original.inputStream() } ?: return@launch files.takeFailed(e.key, FilesHub.EDIT_FAILED)
                val back = staged(file)?.let { if (e.type.isEmpty()) it else it.copy(type = e.type) } ?: return@launch taken.discard(file).let { files.takeFailed(e.key, FilesHub.EDIT_FAILED) }
                discardStaged(drafts.replace(e.key, e.edited, back) ?: back)
            } finally {
                e.release()
            }
        }
    }

    /** Edit [t]'s toast has been put up: from now on its original goes once it's gone ([toastIs]). */
    fun shown(t: UndoToast) {
        stagedEdits[t.undo]?.shown = true
    }

    /** The app locks or closes: no original is held for an Undo any more (its plaintext copy goes). */
    fun letGoStagedEdits() = stagedLets.incrementAndGet().let { stagedEdits.keys.toList().forEach { stagedEdits.remove(it)?.release?.invoke() } }

    /** The toast up now is [t] (null: none): the originals held for an Undo whose toast has gone are let go. */
    fun toastIs(t: UndoToast?) {
        stagedEdits.entries.filter { (undo, e) -> e.shown && (t?.call != STAGED_EDIT || undo != t.undo) }.forEach { (undo, e) -> if (stagedEdits.remove(undo, e)) e.release() }
    }

    /** The uploads of changed drawings: their toast says so ([removed]). */
    private val drawn = ConcurrentHashMap.newKeySet<String>()

    // @feature:attachments.drawing
    /** Where the drawings open in the editor keep their changes, and how these reach their task. */
    val drawings = DrawingFiles(taken, files, scope, io) { item, file, now -> attachTaken(item, file, now) }

    // @feature:attachments.edit-picture
    /**
     * Where the pictures open in the editor keep their edits. A new task's card and a comment's composer hold their
     * files themselves: an edit that was never saved goes beside its original there, which may be the only copy.
     */
    val pictures = PictureFiles(taken, scope, io) { item, file ->
        if (DraftFiles.isKey(item) || CommentFiles.taskOf(item) != null) attachTaken(item, file, System.currentTimeMillis()) else files.keep(KeptFile(file.path, item, file.name))
    }

    /** Stops an upload under way: its placeholder goes when the core says it ended. */
    fun cancel(transfer: String, now: Long) { send { event("cancel").put("now", now).put("transfer", transfer) } }

    // @feature:attachments.remove
    /** Removes an attachment (its file stays a while, so [undo] can take it back); false when no core took it. Its toast comes with the core's end ([removed]). */
    fun remove(item: String, id: String, now: Long): Boolean =
        send { event("remove").put("now", now).put("item", item).put("id", id) }.also { if (!it) drawings.notRemoved(item, id) }

    // @feature:attachments.drawing
    /** The Undo of the removal said in [t] was sent. */
    fun undoing(t: UndoToast) = drawings.undoing(t.item, t.attachment)

    // @feature:attachments.drawing
    /** Toast [t] went: what was drawn on the attachment it said removed goes too (nothing when its Undo was tapped). */
    fun toastGone(t: UndoToast) {
        if (t.kind == "attachmentRemoved") drawings.gone(t.item, t.attachment)
    }

    private val toasts = AtomicLong()

    /**
     * The toast with its Undo (the web's "Attachment removed") for a files flow's end [e]: only a
     * `remove` the core did (`removed`) or a picture or drawing it replaced (`replaced`); null for any other end, a failed one included.
     */
    fun removed(e: FilesNote.Done): UndoToast? {
        val drawing = e.transfer != null && drawn.remove(e.transfer)
        val item = e.item ?: return null
        val id = e.id ?: return null
        // @feature:attachments.edit-picture
        if (e.outcome == "replaced") return UndoToast(undo = toasts.incrementAndGet(), kind = if (drawing) "drawingSaved" else "pictureEdited", count = 1, call = "files", item = item, attachment = e.old ?: return null, instead = id)
        if (e.call == "restore") drawings.restored(item, id)
        if (e.call != "remove") return null
        if (e.outcome != "removed") return null.also { drawings.notRemoved(item, id) }
        // Its own number: a second removal of the same file is a new toast.
        return UndoToast(undo = toasts.incrementAndGet(), kind = "attachmentRemoved", count = 1, call = "files", item = item, attachment = id)
    }

    /** Takes a removed attachment back (the toast's Undo goes through [AppViewModel.undoEvent]); false when no core took it. */
    fun restore(item: String, id: String, now: Long): Boolean = send { restoreEvent(item, id, now) }

    /**
     * Records [text] read from attachment [id] of [item] (`""`: none found), so search finds it; the core
     * tidies and caps it. [textV] is what was tried: [OWN_TEXT] or [OCR_TEXT] (the web's `attachment-text.ts`).
     * [mark]: the write before OCR starts, with the text found so far. The core skips it (`textUnchanged`) when
     * the file was removed or another device got further.
     */
    fun setText(item: String, id: String, text: String, textV: Int, now: Long, mark: Boolean = false) {
        send {
            event("setText").put("now", now).put("item", item).put("id", id).put("text", text).put("textV", textV)
                .put("mark", mark)
        }
    }

    // @feature:attachments.viewer
    /** Downloads and opens attachment [id] of [item] as [transfer] (`Event::Open`); false when no core took it. */
    fun open(item: String, id: String, transfer: String, now: Long): Boolean =
        send { event("open").put("now", now).put("item", item).put("id", id).put("transfer", transfer) }

    /** The picked file's name and size; null when it can't be read. */
    private fun describe(uri: Uri): Pair<String, Long>? = runCatching {
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
            if (!c.moveToFirst()) return@use null
            val name = c.getString(c.getColumnIndexOrThrow(OpenableColumns.DISPLAY_NAME)) ?: uri.lastPathSegment ?: "file"
            val sizeAt = c.getColumnIndex(OpenableColumns.SIZE)
            val size = if (sizeAt >= 0 && !c.isNull(sizeAt)) c.getLong(sizeAt) else 0L
            name to size
        }
    }.getOrNull()

    companion object {
        private const val DAY = 24 * 60 * 60 * 1000L

        /** The core's code for a file too big to attach (the card says `attachment_too_big`). */
        private const val TOO_LARGE = "too_large"

        /**
         * The core's codes for a file that trying again won't attach (its card says why); `cancelled`: the person's own doing.
         * Not `file_io`: it's also a cloud's file read offline, a full disk, and a core that closes while it reads.
         */
        private val REFUSED = setOf("cancelled", "no_access", TOO_LARGE, "quota", "too_many_files")

        /** How often an import's file is sent again by itself in one run ([sendImported]). */
        private const val TRIES = 5

        /** A drawing's type (the core's `DRAWING_TYPE`) and its name's end. */
        const val DRAWING_TYPE = "application/vnd.excalidraw+json"
        const val DRAWING_END = ".excalidraw"

        /** The toast's call for an edit of a new task's card's picture ([undoStagedEdit]). */
        const val STAGED_EDIT = "stagedFiles"

        /** What a file system takes as one name, in bytes, with room to spare. */
        private const val NAME_MAX = 200

        /** [name], which another member may have given, with nothing in it a file system refuses. */
        internal fun bare(name: String) = name.map { if (it == '/' || it == '\\' || it.isISOControl()) '_' else it }.joinToString("")

        /** [name], not too long for a file system, with its end (".jpg") kept. */
        internal fun short(name: String): String {
            if (name.toByteArray().size <= NAME_MAX) return name
            val end = name.substringAfterLast('.', "").takeIf { it.isNotEmpty() && it.length <= 8 }?.let { ".$it" }.orEmpty()
            return name.removeSuffix(end).capped(NAME_MAX - end.toByteArray().size) + end
        }

        /** [name] as a file's of its own on this device: a bare name, not too long, with a drawing's end. */
        internal fun drawingName(name: String): String {
            return bare(name).removeSuffix(DRAWING_END).capped(NAME_MAX).ifEmpty { "Drawing" } + DRAWING_END
        }

        /** A new drawing's name (the web's `drawingName`): [base], then "[base] 2", … past those [taken]. */
        fun freeDrawingName(taken: List<String>, base: String): String {
            val names = taken.mapTo(HashSet()) { it.lowercase() }
            return generateSequence(1) { it + 1 }.map { i -> (if (i == 1) base else "$base $i") + DRAWING_END }.first { it.lowercase() !in names }
        }

        /** A taken file's type: a photo is a JPEG, a scan a PDF, an edited screenshot a PNG; one moved from the old app (movein/) may be anything. */
        internal fun mimeOf(name: String) = when {
            name.endsWith(".pdf", ignoreCase = true) -> "application/pdf"
            name.endsWith(".png", ignoreCase = true) -> "image/png"
            name.endsWith(DRAWING_END, ignoreCase = true) -> DRAWING_TYPE
            name.endsWith(".jpg", ignoreCase = true) || name.endsWith(".jpeg", ignoreCase = true) -> "image/jpeg"
            else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) ?: "application/octet-stream"
        }

        private fun event(name: String) = JSONObject().put("feature", "files").put("event", name)

        /** The core's `restore` of attachment [id] of [item]. */
        fun restoreEvent(item: String, id: String, now: Long): JSONObject = event("restore").put("now", now).put("item", item).put("id", id)

        // @feature:attachments.edit-picture
        /** The Undo of an edited picture: [old] comes back and [id], the edited one, goes. */
        fun putBackEvent(item: String, id: String, old: String, now: Long): JSONObject =
            event("putBack").put("now", now).put("item", item).put("id", id).put("old", old)

        /** [setText]'s `textV`: the file's own text was read. */
        const val OWN_TEXT = 1

        /** [setText]'s `textV`: OCR was tried too. */
        const val OCR_TEXT = 2
    }
}

/** This, cut to at most [bytes] as a file system counts them, and never in the middle of an emoji: half of one can't be in a file's name. */
internal fun String.capped(bytes: Int): String {
    var cut = this
    while (cut.toByteArray().size > bytes || cut.lastOrNull()?.isHighSurrogate() == true) cut = cut.dropLast(1)
    return cut
}
