package com.ensydo.nativeapp.push

import org.unifiedpush.android.connector.FailedReason
import org.unifiedpush.android.connector.PushService
import org.unifiedpush.android.connector.data.PushEndpoint
import org.unifiedpush.android.connector.data.PushMessage

/** What the UnifiedPush distributor tells the app ([Wake]): its endpoint, and wakes. */
class UnifiedPushService : PushService() {

    override fun onNewEndpoint(endpoint: PushEndpoint, instance: String) {
        Wake.upEndpoint(this, endpoint.url, endpoint.pubKeySet?.pubKey, endpoint.pubKeySet?.auth)
    }

    /** The content is always the same wake ({"t":"wake"}): nothing in it to read, the background sync starts. */
    override fun onMessage(message: PushMessage, instance: String) {
        Wake.received(this, "unifiedpush", null)
    }

    override fun onRegistrationFailed(reason: FailedReason, instance: String) {
        Wake.upFailed(this, reason.name)
    }

    override fun onUnregistered(instance: String) {
        Wake.upFailed(this, "UNREGISTERED")
    }
}
