package com.ensydo.app

import android.app.Activity
import android.os.Bundle
import com.ensydo.nativeapp.capture.OldIntents

/**
 * A tap in a widget's list: ticks a task off (nothing shows), or opens it or a list widget's place in the app.
 * Invisible and gone at once; no other app can start it.
 */
class WidgetAction : Activity() {

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val item = intent.getStringExtra(TodayWidget.ITEM)
        val place = intent.getStringExtra(OldIntents.PLACE)
        if (item == null && place != null && state == null) startActivity(TodayWidget.app(this).putExtra(OldIntents.PLACE, place))
        if (item != null && state == null) {
            when (intent.action) {
                TodayWidget.TICK -> TodayWidget.ticked(applicationContext, item, intent.getStringExtra(TodayWidget.OCC).orEmpty())
                TodayWidget.OPEN -> startActivity(TodayWidget.app(this).putExtra(OldIntents.TASK, item))
            }
        }
        finish()
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
    }
}
