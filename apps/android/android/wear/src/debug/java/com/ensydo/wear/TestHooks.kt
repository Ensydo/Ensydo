package com.ensydo.wear

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import java.io.File

/**
 * Debug builds only, for checks on an emulator without a paired phone:
 * `adb shell run-as com.ensydo.app sh -c 'cat > files/test-view.json' < view.json`, then
 * `adb shell am broadcast -n com.ensydo.app/com.ensydo.wear.TestHooks -a com.ensydo.wear.TEST_VIEW`
 * puts that view as if the phone had sent it. `TEST_CLEAR` empties the outbox and drops the ticks
 * still in their undo window.
 */
class TestHooks : BroadcastReceiver() {
    override fun onReceive(c: Context, intent: Intent) {
        when (intent.action) {
            "com.ensydo.wear.TEST_VIEW" -> Repo.onView(c, File(c.filesDir, "test-view.json").readText())
            "com.ensydo.wear.TEST_CLEAR" -> {
                Repo.reset()
                Repo.sent(c, Outbox.all(c).map { it.qid }.toSet())
            }
        }
    }
}
