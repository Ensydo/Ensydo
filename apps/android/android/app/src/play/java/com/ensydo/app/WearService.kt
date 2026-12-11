package com.ensydo.app

import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.WearableListenerService

/** Messages from the watch app (WatchView.handle): a new task, a tick, a request for the view. */
class WearService : WearableListenerService() {
    override fun onMessageReceived(event: MessageEvent) {
        val c = applicationContext
        WatchView.handle(c, event.path, event.data ?: ByteArray(0)) { Wear.publish(c, force = true) }
    }
}
