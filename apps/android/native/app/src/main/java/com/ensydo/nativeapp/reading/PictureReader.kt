package com.ensydo.nativeapp.reading

import android.app.ActivityManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.graphics.Bitmap
import android.os.IBinder
import android.os.RemoteException
import kotlin.time.Duration.Companion.minutes
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull

/**
 * The words in pictures, read in a process of their own ([ReaderService]) that has none of the app's
 * files, keys or permissions and gets only the pixels: a picture that breaks the reader ends that
 * process and not the app, and one that hangs it is ended with it
 * (docs/decisions/native-app-reads-pictures-in-an-isolated-process.md).
 */
// @feature:attachments.text-search
class PictureReader(private val context: Context) : PictureText {
    private var link: Link? = null
    private var broken = false

    override suspend fun start(): Boolean {
        link?.let { if (!it.gone.isCompleted) return true }
        close()
        if (broken || context.getSystemService(ActivityManager::class.java)?.isLowRamDevice == true) return false
        val new = Link().also { link = it }
        var ready = false
        try {
            ready = context.bindService(Intent(context, ReaderService::class.java), new, Context.BIND_AUTO_CREATE) &&
                withTimeoutOrNull(START) { new.reader.await() } != null
            broken = !ready
        } finally {
            // The account can go meanwhile, too.
            if (!ready) close()
        }
        return ready
    }

    override suspend fun read(picture: Bitmap): String? {
        val now = checkNotNull(link) { "not started" }
        val answer = CompletableDeferred<String?>()
        val ends = now.gone.invokeOnCompletion { answer.complete(null) }
        var words: String? = null
        try {
            val reader = checkNotNull(now.reader.await()) { "not started" }
            try {
                reader.read(picture, object : IPictureWords.Stub() {
                    override fun words(words: String?) {
                        answer.complete(words)
                    }
                })
            } catch (_: RemoteException) {
                return null
            } finally {
                // The other process has its own copy.
                picture.recycle()
            }
            words = withTimeoutOrNull(LIMIT) { answer.await() }
            return words
        } finally {
            ends.dispose()
            // Too long, broken, or nobody waits for it any more: its process goes, whatever it does.
            if (words == null) close()
        }
    }

    /** The service ends its process once nobody is bound to it. */
    override fun close() {
        link?.let(context::unbindService)
        link = null
    }

    private class Link : ServiceConnection {
        /** Null: the process runs, but can't read. */
        val reader = CompletableDeferred<IPictureReader?>()

        /** The process ended. */
        val gone = CompletableDeferred<Unit>()

        override fun onServiceConnected(name: ComponentName, binder: IBinder) {
            // One that ended is started again by the system while it's bound: not this one's any more.
            reader.complete(IPictureReader.Stub.asInterface(binder))
        }

        override fun onServiceDisconnected(name: ComponentName) = end()

        override fun onBindingDied(name: ComponentName) = end()

        override fun onNullBinding(name: ComponentName) = end()

        private fun end() {
            reader.complete(null)
            gone.complete(Unit)
        }
    }

    internal companion object {
        /** The web's `TIMEOUT_MS`. */
        val LIMIT = 2.minutes

        /** The process and its word data take about a second. */
        val START = 20.seconds
    }
}
