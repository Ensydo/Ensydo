package com.ensydo.app

import android.app.NotificationManager
import android.app.usage.UsageStatsManager
import android.content.Context
import android.os.Build
import android.os.PowerManager
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** What the app (NativePlugin) and the background page (BackgroundRunner.Bridge) share. */
object NativeApi {

    /** Removes the reminders of tasks that were done or deleted elsewhere. */
    fun retract(c: Context, idsJson: String) {
        try {
            val ids = JSONArray(idsJson)
            for (i in 0 until ids.length()) Reminders.dismiss(c, ids.optString(i))
        } catch (_: JSONException) {
            // nothing to retract
        }
    }

    private fun bucket(b: Int): String =
        when {
            b >= UsageStatsManager.STANDBY_BUCKET_RESTRICTED -> "restricted"
            b >= UsageStatsManager.STANDBY_BUCKET_RARE -> "rare"
            b >= UsageStatsManager.STANDBY_BUCKET_FREQUENT -> "frequent"
            b >= UsageStatsManager.STANDBY_BUCKET_WORKING_SET -> "working"
            else -> "active"
        }

    /** The health check in Settings → Notifications. */
    @Throws(JSONException::class)
    fun status(c: Context): JSONObject {
        val s = JSONObject()
        s.put("notifications", c.getSystemService(NotificationManager::class.java).areNotificationsEnabled())
        s.put("exactAlarms", Reminders.canExact(c))
        s.put("unrestricted", Build.VERSION.SDK_INT < 23 || c.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(c.packageName))
        // "Pause app activity if unused": after a few months without opening the app, Android
        // would cancel its alarms (and so every reminder).
        if (Build.VERSION.SDK_INT >= 30) s.put("keptIfUnused", c.packageManager.isAutoRevokeWhitelisted)
        if (Build.VERSION.SDK_INT >= 28) s.put("bucket", bucket(c.getSystemService(UsageStatsManager::class.java).appStandbyBucket))
        Reminders.next(c)?.let { s.put("next", JSONObject().put("at", it.at).put("title", it.title)) }
        Store.prefs(c).getString("lastRun", null)?.let { s.put("lastRun", JSONObject(it)) }
        s.put("fired", Reminders.firedLog(c))
        s.put("queued", Store.queue(c).length())
        s.put("quickAddNotification", QuickAdd.notificationOn(c))
        s.put("wake", Push.state(c))
        return s
    }
}
