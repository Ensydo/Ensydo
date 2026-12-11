package com.ensydo.app

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import kotlin.concurrent.thread

/**
 * A tap in the widget's list: ticks a task off (queued, nothing shown) or opens it in the app.
 * Invisible and gone at once.
 */
class WidgetAction : Activity() {

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val item = intent.getStringExtra(Reminders.EXTRA_ITEM)
        val c = applicationContext
        if (item != null && intent.action == TodayWidget.TICK) {
            val occ = intent.getStringExtra(Reminders.EXTRA_OCC)
            thread { Reminders.done(c, item, occ) }
        } else if (item != null && intent.action == TodayWidget.OPEN) {
            startActivity(
                Intent(c, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                    .putExtra(MainActivity.EXTRA_TASK, item)
            )
        }
        finish()
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
    }
}
