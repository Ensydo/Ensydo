package com.ensydo.nativeapp.capture

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import com.ensydo.nativeapp.AddEnds
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/**
 * Shares from another app saved as tasks (the web's `saveShared`): once the app is unlocked and
 * has its Inbox ([ready]), the core's `add` feature makes an Inbox task of each ([send]: its
 * `shared` event, which words the title and description, crates/ensydo-core/src/features/shared.rs);
 * its files attach to it through the attach path ([attach]), and its card opens ([open]), as the
 * web opens the new task. One at a time, in the order shared. Main thread, but for reading the
 * files' names.
 */
// @feature:capture.share-target
class ShareTarget(
    private val scope: CoroutineScope,
    private val resolver: ContentResolver,
    private val ready: suspend () -> Unit,
    private val addEnds: AddEnds,
    private val send: (() -> JSONObject) -> Boolean,
    private val attach: (task: String, files: List<Uri>, now: Long) -> Unit,
    private val open: suspend (task: String) -> Unit,
) {
    private val turns = Mutex()
    private val unsaved = MutableStateFlow(0)

    /** How many shares aren't saved yet: only in memory, so gone if Android ends the app ([com.ensydo.nativeapp.ui.ShareWaiting] says so). */
    val waiting: StateFlow<Int> = unsaved.asStateFlow()

    /**
     * Saves [s]; its files attach as [files] does it (a photo the app took itself goes its own way: [com.ensydo.nativeapp.AttachActions.attachStaged]).
     * [mine]: whether the account now unlocked is the one it's for (else nothing is saved). [show]: its card opens.
     */
    fun take(s: SharedIn, mine: () -> Boolean = { true }, show: Boolean = true, files: (task: String) -> Unit = { task -> if (s.files.isNotEmpty()) attach(task, s.files, s.at) }) {
        unsaved.update { it + 1 }
        scope.launch {
            turns.withLock {
                ready()
                if (!mine()) return@withLock
                val names = withContext(Dispatchers.IO) { s.files.map(::nameOf) }
                // The id of this add, as the core ends it (adds end in the order sent).
                val id = async(start = CoroutineStart.UNDISPATCHED) { addEnds.next() }
                val sent = send {
                    JSONObject().put("feature", "add").put("event", "shared").put("now", s.at)
                        .put("title", s.title).put("text", s.text).put("files", JSONArray(names))
                }
                if (!sent) {
                    id.cancel()
                    Log.w(TAG, "a share wasn't saved: no core")
                    return@withLock
                }
                addEnds.sent()
                val task = id.await()
                if (task == null) {
                    Log.w(TAG, "a share wasn't saved")
                    return@withLock
                }
                files(task)
                if (show) open(task)
            }
        }.invokeOnCompletion { unsaved.update { it - 1 } }
    }

    private fun nameOf(uri: Uri): String {
        runCatching {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst() && !c.isNull(0)) return c.getString(0)
            }
        }
        return uri.lastPathSegment.takeUnless { it.isNullOrEmpty() } ?: "file"
    }

    private companion object {
        const val TAG = "EnsydoShare"
    }
}
