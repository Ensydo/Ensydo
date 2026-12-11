package com.ensydo.app

import android.app.Notification
import android.content.Context

/**
 * Notices with task text are private: on a locked phone they show as [title] only, without the
 * task's title or body (Aimjo0hv). The phone's own lock-screen setting decides the rest (all
 * content, this public version, or nothing); there's no app setting for it.
 */
object LockScreen {

    fun private(c: Context, b: Notification.Builder, title: String): Notification.Builder {
        // The public version is never posted on its own, so it needs no channel.
        @Suppress("DEPRECATION")
        val public = Notification.Builder(c)
            .setSmallIcon(R.drawable.ic_stat_ensydo)
            .setContentTitle(title)
            .build()
        return b.setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(public)
    }
}
