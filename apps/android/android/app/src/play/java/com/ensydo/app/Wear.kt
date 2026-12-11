package com.ensydo.app

import android.content.Context
import android.content.SharedPreferences
import android.util.Log
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.wearable.PutDataMapRequest
import com.google.android.gms.wearable.Wearable
import java.security.MessageDigest

/**
 * The watch app (Wear OS) in the Play build: the phone puts the watch's view of the snapshot
 * (WatchView) on the Wearable Data Layer, where a paired watch with the app reads it, also when
 * it was away while the view changed. Needs Google Play services (every Wear OS phone has them);
 * the F-Droid build has no watch app (its Wear.kt does nothing).
 */
object Wear {
    private const val TAG = "EnsydoWear"
    const val inBuild = true
    /**
     * The SHA-256 of the view last put, so an unchanged one isn't put again on every refresh. Only
     * the hash: the view holds titles and list names, and these preferences aren't sealed.
     */
    private const val LAST = "watchViewSent"
    private val HASH = Regex("[0-9a-f]{64}")

    internal fun digest(view: String): String =
        MessageDigest.getInstance("SHA-256").digest(view.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }

    internal fun unchanged(prefs: SharedPreferences, view: String): Boolean =
        prefs.getString(LAST, null) == digest(view)

    internal fun remember(prefs: SharedPreferences, view: String) {
        prefs.edit().putString(LAST, digest(view)).apply()
    }

    /** Older builds kept the whole view here in plain text: drop it. */
    private fun dropPlain(prefs: SharedPreferences) {
        val last = prefs.getString(LAST, null) ?: return
        if (!HASH.matches(last)) prefs.edit().remove(LAST).apply()
    }

    private fun available(c: Context): Boolean =
        try {
            GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(c) == ConnectionResult.SUCCESS
        } catch (_: Exception) {
            false
        }

    /** Puts the view if it changed since (`force`: even if not, the watch asked for it). */
    fun publish(c: Context, force: Boolean = false) {
        val prefs = Store.prefs(c)
        dropPlain(prefs)
        if (!available(c)) return
        val view = WatchView.build(c).toString()
        if (!force && unchanged(prefs, view)) return
        try {
            val req = PutDataMapRequest.create(WatchView.PATH_VIEW).apply {
                dataMap.putString("view", view)
                // A forced put must still change the item, or the watch hears nothing.
                if (force) dataMap.putLong("asked", System.currentTimeMillis())
            }.asPutDataRequest().setUrgent()
            Wearable.getDataClient(c).putDataItem(req)
                .addOnSuccessListener { remember(prefs, view) }
                .addOnFailureListener { Log.w(TAG, "putting the watch view failed", it) }
        } catch (e: Exception) {
            Log.w(TAG, "putting the watch view failed", e)
        }
    }
}
