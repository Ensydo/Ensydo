package com.ensydo.nativeapp.core

import android.content.Context
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.launch

/**
 * What the device keeps for a start: who is signed in, the list that was open and the Inbox's id;
 * [unreadable] when a session is kept but couldn't be read for now (the Keystore failed); the view
 * shown last ([lastView], `nav/LastView`'s words), which the start opens again.
 */
class Kept(val session: Session?, val lastSpace: String?, val inbox: String?, val unreadable: Boolean = false, val lastView: String? = null)

/**
 * The parts of a cold start that need nothing but the device, begun the moment the activity is
 * made: the Rust library loads (JNA, dlopen, UniFFI's checks) while the session is read from the
 * Keystore. Neither waits for the main thread, which builds the first screen meanwhile. The view model
 * takes [kept] and opens the store.
 */
object ColdStart {
    const val LAST_SPACE = "lastSpace"
    const val INBOX = "inboxId"

    /** The view shown last (the web's `ensydo:view`, in its words: nav/LastView). */
    const val LAST_VIEW = "lastView"

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @Volatile
    private var begun = false

    @Volatile
    private var early: Deferred<Kept>? = null

    /** Once per process; from the main thread, before the first view model. */
    fun begin(c: Context) {
        if (begun) return
        begun = true
        val app = c.applicationContext
        // Whoever needs the library first waits for this load ([CoreLibrary]); a failed one fails there again, and is told there.
        scope.launch {
            runCatching { CoreLibrary.load() }.onFailure { Log.e("Ensydo", "the core's library didn't load: ${it::class.simpleName}") }
            StartMarks.mark("library")
        }
        early = scope.async { read(app) }
    }

    /** What [begin] read, the first time; read anew after that (signed in or out meanwhile). Off the main thread. */
    suspend fun kept(c: Context): Kept {
        val first = early
        early = null
        return first?.await() ?: read(c)
    }

    private fun read(c: Context): Kept {
        val read = runCatching { DeviceKeys(c).session() }
        read.exceptionOrNull()?.let { Log.w("Ensydo", "the session couldn't be read for now: ${it::class.simpleName}") }
        val prefs = c.getSharedPreferences("ensydo", 0)
        return Kept(read.getOrNull(), prefs.getString(LAST_SPACE, null), prefs.getString(INBOX, null), read.isFailure, prefs.getString(LAST_VIEW, null))
            .also { StartMarks.mark("session") }
    }
}
