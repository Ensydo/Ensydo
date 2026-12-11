package com.ensydo.app

import android.content.Context
import android.util.Log
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging

/**
 * FCM in the Play build: wakes come through Google Play services, which keep one connection for
 * all apps (no ongoing notification, no battery cost of our own). Only when Play services are
 * there and the server sends through this build's Firebase project (the server's key and the
 * app's google-services.json); otherwise Push.kt falls back to UnifiedPush.
 */
object Fcm {
    private const val TAG = "EnsydoFcm"
    const val inBuild = true

    /** This build's Firebase project: none without google-services.json. */
    private fun project(c: Context): String? =
        try {
            FirebaseApp.getApps(c).firstOrNull()?.options?.projectId
        } catch (_: Exception) {
            null
        }

    fun available(c: Context, project: String?): Boolean {
        if (project == null || project != project(c)) return false
        return try {
            GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(c) == ConnectionResult.SUCCESS
        } catch (_: Exception) {
            false
        }
    }

    fun token(c: Context, done: (String?) -> Unit) {
        try {
            FirebaseMessaging.getInstance().token.addOnCompleteListener { t ->
                if (t.isSuccessful) done(t.result) else {
                    Log.w(TAG, "no FCM token", t.exception)
                    done(null)
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "FCM token", e)
            done(null)
        }
    }
}
