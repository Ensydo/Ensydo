package com.ensydo.nativeapp.reading

import android.app.Service
import android.content.Intent
import android.graphics.Bitmap
import android.os.IBinder
import android.os.Process

/**
 * Tesseract's process ([PictureReader] is the app's side): isolated (the manifest), so it has none of
 * the app's files, keys or permissions and no network. It lives while the app is bound to it.
 */
class ReaderService : Service() {
    override fun onBind(intent: Intent): IBinder? {
        val tesseract = Tesseract.load(assets) ?: return null
        return object : IPictureReader.Stub() {
            override fun read(picture: Bitmap, answer: IPictureWords) {
                val before = Process.getThreadPriority(Process.myTid())
                Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND)
                val words = try {
                    synchronized(tesseract) { tesseract.words(picture) }.take(FileTexts.ENOUGH)
                } catch (_: Throwable) {
                    null
                } finally {
                    Process.setThreadPriority(before)
                }
                answer.words(words)
            }
        }
    }

    /** Ends a reading that hangs, and gives the memory back at once. */
    override fun onUnbind(intent: Intent): Boolean {
        Process.killProcess(Process.myPid())
        return false
    }
}
