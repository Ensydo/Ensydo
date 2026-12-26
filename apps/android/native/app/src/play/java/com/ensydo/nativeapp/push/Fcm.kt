package com.ensydo.nativeapp.push

import android.content.Context
import android.util.Log
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.tasks.Tasks
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import java.util.concurrent.TimeUnit

/**
 * FCM in the Play build: wakes come through Google Play services, which keep one connection for
 * all apps. Only where they're there and the server sends through this build's Firebase project
 * (none under com.ensydo.nativeapp: app/build.gradle); otherwise [Wake] uses UnifiedPush.
 * The token is asked for only once FCM is picked for an account (the manifest turns Firebase's
 * own start off).
 */
object Fcm : Wake.Google {
    private const val TAG = "EnsydoFcm"
    private const val FORGET_SECONDS = 5L

    private fun project(c: Context): String? = runCatching { FirebaseApp.getApps(c).firstOrNull()?.options?.projectId }.getOrNull()

    override fun available(c: Context, project: String?): Boolean {
        if (project == null || project != project(c)) return false
        return runCatching { GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(c) == ConnectionResult.SUCCESS }.getOrDefault(false)
    }

    override fun token(c: Context, done: (String?) -> Unit) {
        try {
            FirebaseMessaging.getInstance().token.addOnCompleteListener { t ->
                if (!t.isSuccessful) Log.w(TAG, "no FCM token: ${t.exception?.javaClass?.simpleName}")
                done(if (t.isSuccessful) t.result else null)
            }
        } catch (e: Exception) {
            Log.w(TAG, "FCM token: ${e::class.simpleName}")
            done(null)
        }
    }

    override fun forget(c: Context) {
        Tasks.await(FirebaseMessaging.getInstance().deleteToken(), FORGET_SECONDS, TimeUnit.SECONDS)
    }
}
