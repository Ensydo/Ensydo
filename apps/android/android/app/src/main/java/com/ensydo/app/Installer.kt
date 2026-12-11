package com.ensydo.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build

/**
 * Who installed the app and when, and the way to its store page: the store review prompt asks
 * only when Google Play installed the app (Review.kt, https://app.ensydo.com/t/BSEQ5pHl), never in
 * a sideloaded APK of the Play build.
 */
object Installer {
    const val PLAY = "com.android.vending"

    /** The package that installed this app (Play: com.android.vending), null when unknown or adb */
    fun source(c: Context): String? = try {
        if (Build.VERSION.SDK_INT >= 30) {
            c.packageManager.getInstallSourceInfo(c.packageName).installingPackageName
        } else {
            @Suppress("DEPRECATION")
            c.packageManager.getInstallerPackageName(c.packageName)
        }
    } catch (_: Exception) {
        null
    }

    fun fromPlay(c: Context): Boolean = source(c) == PLAY

    /** When this app was first installed on the phone (ms), kept across updates; 0 if unknown */
    fun installedAt(c: Context): Long = try {
        c.packageManager.getPackageInfo(c.packageName, 0).firstInstallTime
    } catch (_: Exception) {
        0L
    }

    /** Play's page for the app: in the Play Store app, else in the browser */
    fun storePage(pkg: String): List<Intent> = listOf(
        Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$pkg")).setPackage(PLAY),
        Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=$pkg")),
    ).onEach { it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
}
