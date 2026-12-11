package com.ensydo.app

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/** Wakes and new tokens from FCM (Push.kt). */
class FcmService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        Push.fcmToken(this, token)
    }

    /** Always the same wake ({t: "wake"}): sync. A high-priority one may start work in Doze. */
    override fun onMessageReceived(message: RemoteMessage) {
        val urgency = if (message.originalPriority == RemoteMessage.PRIORITY_HIGH) "high" else "normal"
        Push.received(this, "fcm", urgency)
    }
}
