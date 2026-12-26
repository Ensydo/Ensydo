package com.ensydo.nativeapp.store

import android.app.Activity
import android.content.Context
import com.ensydo.shared.Installer
import com.google.android.play.core.appupdate.AppUpdateInfo
import com.google.android.play.core.appupdate.AppUpdateManager
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.UpdateAvailability
import org.json.JSONObject

/**
 * A new app version from Google Play (YfZmPVwu): Play's In-App Updates,
 * its own "Update available" screen over the app. AppUpdate decides when to ask and what to do with
 * it; this only says what Play knows and starts the immediate flow. Only when Play
 * installed the app (Installer): a sideloaded or debug APK has nothing to update from Play.
 */
object PlayUpdate {
    const val BUILD = true

    /** Asks for the immediate flow's result; nothing waits for it (cancelled: the app carries on). */
    private const val REQUEST = 0x5550

    /** Play's update manager; tests put a FakeAppUpdateManager here */
    var manager: (Context) -> AppUpdateManager = { AppUpdateManagerFactory.create(it) }

    /**
     * `state`: "available" (a newer version on Play), "inProgress" (an immediate update was
     * started and left: to be resumed), "none", "unavailable" (not installed from Play) or
     * "failed" (Play didn't answer: offline, no Play Store); with `versionCode` and `immediate`
     * (Play allows the immediate flow) when it answered.
     */
    fun info(c: Context, done: (JSONObject) -> Unit) {
        if (!Installer.fromPlay(c)) return done(JSONObject().put("state", "unavailable"))
        manager(c).appUpdateInfo.addOnCompleteListener { t ->
            if (!t.isSuccessful) return@addOnCompleteListener done(JSONObject().put("state", "failed"))
            val i = t.result
            done(
                JSONObject()
                    .put("state", stateOf(i))
                    .put("versionCode", i.availableVersionCode())
                    .put("immediate", i.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE)),
            )
        }
    }

    /**
     * Starts Play's immediate update screen (download, install, restart) for a newer version, or
     * resumes one left in progress. `done`: "started", "none" (nothing to update, or Play doesn't
     * allow the immediate flow for it), "unavailable" or "failed".
     */
    fun start(a: Activity, done: (String) -> Unit) {
        if (!Installer.fromPlay(a)) return done("unavailable")
        val m = manager(a)
        // A fresh info each time: one can start a flow only once.
        m.appUpdateInfo.addOnCompleteListener { t ->
            if (!t.isSuccessful) return@addOnCompleteListener done("failed")
            val i = t.result
            // One in progress is resumed as it is (Play lists no allowed types for it then).
            val state = stateOf(i)
            if (state == "none" || (state == "available" && !i.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE))) {
                return@addOnCompleteListener done("none")
            }
            val started = try {
                m.startUpdateFlowForResult(i, a, AppUpdateOptions.defaultOptions(AppUpdateType.IMMEDIATE), REQUEST)
            } catch (_: Exception) {
                false
            }
            done(if (started) "started" else "failed")
        }
    }

    private fun stateOf(i: AppUpdateInfo): String = when (i.updateAvailability()) {
        UpdateAvailability.UPDATE_AVAILABLE -> "available"
        UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS -> "inProgress"
        else -> "none"
    }
}
