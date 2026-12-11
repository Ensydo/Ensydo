package com.ensydo.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import java.io.File
import kotlin.concurrent.thread

/**
 * Debug builds only (apps/android/test/reliability.ts): what Android otherwise does on its own
 * schedule, on request. `am broadcast -n com.ensydo.app/.TestHooks -a com.ensydo.app.TEST_RUN`
 * starts a background run now (WorkManager won't run the periodic one early, not even with
 * `cmd jobscheduler run -f`); `...TEST_WATCHDOG` runs the watchdog's check; `...TEST_REMINDER`
 * posts the test reminder (in a minute) and `...TEST_ACTIVITY --es key k` an activity notice, to
 * check how they stack (NoticeGroup). `...TEST_SNAPSHOT` copies the snapshot, which the Keystore
 * seals on disk (Vault), as plain JSON to files/native/test-snapshot.json for the test to read.
 */
class TestHooks : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val c = context.applicationContext
        when (intent.action) {
            "com.ensydo.app.TEST_RUN" -> BackgroundWork.runSoon(c)
            "com.ensydo.app.TEST_REMINDER" -> Reminders.test(c)
            "com.ensydo.app.TEST_SNAPSHOT" ->
                File(c.filesDir, "native").apply { mkdirs() }.resolve("test-snapshot.json")
                    .writeText(Store.snapshot(c).toString())
            "com.ensydo.app.TEST_ACTIVITY" -> {
                val key = intent.getStringExtra("key") ?: "test"
                ActivityNotice.show(c, key, "Anna commented ($key)", "A test notice", null)
            }
            "com.ensydo.app.TEST_WATCHDOG" -> {
                val result = goAsync()
                thread {
                    try {
                        Watchdog.check(c)
                    } finally {
                        result.finish()
                    }
                }
            }
        }
    }
}
