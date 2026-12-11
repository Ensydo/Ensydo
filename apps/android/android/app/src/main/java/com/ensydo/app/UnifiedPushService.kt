package com.ensydo.app

import org.unifiedpush.android.connector.FailedReason
import org.unifiedpush.android.connector.PushService
import org.unifiedpush.android.connector.data.PushEndpoint
import org.unifiedpush.android.connector.data.PushMessage

/** What the UnifiedPush distributor tells the app (Push.kt): its endpoint, and wakes. */
class UnifiedPushService : PushService() {

    override fun onNewEndpoint(endpoint: PushEndpoint, instance: String) {
        Push.upEndpoint(this, endpoint.url, endpoint.pubKeySet?.pubKey, endpoint.pubKeySet?.auth)
    }

    /** The content is always the same wake ({"t":"wake"}); nothing in it to read. */
    override fun onMessage(message: PushMessage, instance: String) {
        Push.received(this, "unifiedpush", null)
    }

    override fun onRegistrationFailed(reason: FailedReason, instance: String) {
        Push.upFailed(this, reason.name)
    }

    override fun onUnregistered(instance: String) {
        Push.upFailed(this, "UNREGISTERED")
    }
}
