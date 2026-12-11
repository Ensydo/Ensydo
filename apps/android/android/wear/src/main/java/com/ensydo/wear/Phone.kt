package com.ensydo.wear

import android.content.Context
import android.util.Log
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.CapabilityClient
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.Wearable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** The phone over the Wearable Data Layer: the phone app's WatchView.kt is the other side. */
object Phone {
    private const val TAG = "EnsydoWear"
    const val PATH_VIEW = "/ensydo/snapshot"
    const val PATH_HELLO = "/ensydo/hello"
    /** The phone app announces this (its res/values/wear.xml) */
    const val CAPABILITY = "ensydo_phone"
    private const val WAIT_S = 15L

    /** One at a time, in order */
    private val worker = Executors.newSingleThreadExecutor()

    /** Sends what waits in the outbox to the phone, if it's reachable; what it took leaves it. */
    fun flush(c: Context) {
        val app = c.applicationContext
        worker.execute {
            try {
                val waiting = Outbox.all(app)
                if (waiting.isEmpty()) return@execute
                val nodes = phones(app)
                if (nodes.isEmpty()) return@execute
                val taken = mutableSetOf<String>()
                val messages = Wearable.getMessageClient(app)
                for (e in waiting) {
                    // Normally one phone; any that takes it counts (the phone takes each once).
                    val ok = nodes.any { node ->
                        try {
                            Tasks.await(messages.sendMessage(node, e.path, e.bytes()), WAIT_S, TimeUnit.SECONDS)
                            true
                        } catch (ex: Exception) {
                            Log.w(TAG, "sending ${e.path} failed", ex)
                            false
                        }
                    }
                    // Stop at the first that didn't go: the rest keep their order.
                    if (!ok) break
                    taken += e.qid
                }
                Repo.sent(app, taken)
            } catch (ex: Exception) {
                Log.w(TAG, "flush failed", ex)
            }
        }
    }

    /** The phone's last view (it's kept on the watch's side of the Data Layer), else asks for it. */
    fun fetch(c: Context) {
        val app = c.applicationContext
        worker.execute {
            try {
                val items = Tasks.await(Wearable.getDataClient(app).dataItems, WAIT_S, TimeUnit.SECONDS)
                var found = false
                try {
                    for (item in items) {
                        if (item.uri.path != PATH_VIEW) continue
                        val view = DataMapItem.fromDataItem(item).dataMap.getString("view") ?: continue
                        Repo.onView(app, view)
                        found = true
                    }
                } finally {
                    items.release()
                }
                if (!found) for (node in phones(app)) {
                    Tasks.await(Wearable.getMessageClient(app).sendMessage(node, PATH_HELLO, ByteArray(0)), WAIT_S, TimeUnit.SECONDS)
                }
            } catch (ex: Exception) {
                Log.w(TAG, "fetch failed", ex)
            }
        }
        flush(app)
    }

    /** Reachable phones with the app */
    private fun phones(c: Context): List<String> {
        val info = Tasks.await(
            Wearable.getCapabilityClient(c).getCapability(CAPABILITY, CapabilityClient.FILTER_REACHABLE),
            WAIT_S,
            TimeUnit.SECONDS,
        )
        return info.nodes.sortedByDescending { it.isNearby }.map { it.id }
    }
}
