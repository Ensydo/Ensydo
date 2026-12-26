package com.ensydo.nativeapp.watch

import android.content.Context
import android.util.Log
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.PutDataMapRequest
import com.google.android.gms.wearable.Wearable
import java.util.concurrent.TimeUnit

/**
 * The Wearable Data Layer in the Play build ([WatchLink]): the view is a DataItem, which a paired
 * watch with the app gets also when it was away while it changed. Every phone with a Wear OS
 * watch has Google Play services; without them nothing happens here.
 */
object Wear : WatchLink.Layer {
    private const val TAG = "EnsydoWatch"
    private const val LOOK_S = 5L

    private fun available(c: Context): Boolean =
        runCatching { GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(c) == ConnectionResult.SUCCESS }.getOrDefault(false)

    override fun watchHere(c: Context): Boolean = available(c) &&
        runCatching { Tasks.await(Wearable.getNodeClient(c).connectedNodes, LOOK_S, TimeUnit.SECONDS).isNotEmpty() }.getOrDefault(false)

    override fun put(c: Context, view: String, asked: Long, done: () -> Unit) {
        if (!available(c)) return
        try {
            val req = PutDataMapRequest.create(WatchLink.VIEW).apply {
                dataMap.putString(WatchLink.VIEW_FIELD, view)
                if (asked != 0L) dataMap.putLong(WatchLink.ASKED_FIELD, asked)
            }.asPutDataRequest().setUrgent()
            Wearable.getDataClient(c).putDataItem(req)
                // Where it ends, not on the main thread: [done] may wait for a view being worked out.
                .addOnSuccessListener({ it.run() }) { done() }
                .addOnFailureListener { Log.w(TAG, "the watch's view wasn't put: ${it::class.simpleName}") }
        } catch (e: Exception) {
            Log.w(TAG, "the watch's view wasn't put: ${e::class.simpleName}")
        }
    }
}
