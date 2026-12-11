package com.ensydo.wear

import com.google.android.gms.wearable.CapabilityInfo
import com.google.android.gms.wearable.DataEvent
import com.google.android.gms.wearable.DataEventBuffer
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.WearableListenerService

/** The phone's new views; and when the phone comes back in reach, the outbox goes. */
class ListenerService : WearableListenerService() {
    override fun onDataChanged(events: DataEventBuffer) {
        for (e in events) {
            if (e.type != DataEvent.TYPE_CHANGED || e.dataItem.uri.path != Phone.PATH_VIEW) continue
            val view = DataMapItem.fromDataItem(e.dataItem).dataMap.getString("view") ?: continue
            Repo.onView(applicationContext, view)
        }
        // The phone just sent: it's there.
        Phone.flush(applicationContext)
    }

    override fun onCapabilityChanged(info: CapabilityInfo) {
        if (info.nodes.isNotEmpty()) Phone.flush(applicationContext)
    }
}
