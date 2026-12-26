package com.ensydo.nativeapp.watch

import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.WearableListenerService

/** Messages from the watch app ([WatchLink.handle]), on the service's own thread, one at a time. */
class WearService : WearableListenerService() {
    override fun onMessageReceived(event: MessageEvent) {
        WatchLink.handle(applicationContext, event.path, event.data ?: ByteArray(0))
    }
}
