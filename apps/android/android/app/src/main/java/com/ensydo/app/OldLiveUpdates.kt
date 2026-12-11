package com.ensydo.app

import android.content.Context
import java.io.File

/**
 * What the live updater (@capgo/capacitor-updater) left behind on a phone that took live updates
 * before v5HB8aXi: the app runs only its APK's web code since, so its downloaded bundles (a few MB
 * each) and its device ID are dead weight. Capacitor itself already ignores the bundle a live update had switched to
 * on the first start of a new APK (Bridge.isNewBinary clears `serverBasePath`), and
 * BackgroundRunner never reads it.
 */
object OldLiveUpdates {

    /** Removes them; a no-op where there are none (every start after the first, new installs). */
    fun clear(c: Context) {
        File(c.filesDir, "versions").deleteRecursively()
        File(c.cacheDir, "capgo_downloads").deleteRecursively()
        c.filesDir.listFiles { f ->
            f.isFile && ((f.name.startsWith("update_") && f.name.endsWith(".dat")) ||
                (f.name.startsWith("temp_") && f.name.endsWith(".tmp")))
        }?.forEach { it.delete() }
        // Its device ID, read by nothing now.
        c.deleteSharedPreferences("capgo_device_id")
    }
}
