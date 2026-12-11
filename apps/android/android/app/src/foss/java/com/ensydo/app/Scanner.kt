package com.ensydo.app

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.IntentSender
import android.net.Uri

/** The F-Droid build has no Google code: no document scanner (the Play build's Scanner.kt). */
object Scanner {
    fun available(c: Context): Boolean = false

    fun start(a: Activity, ready: (IntentSender) -> Unit, failed: (Exception) -> Unit) =
        failed(UnsupportedOperationException("No scanner in this build"))

    fun pdf(data: Intent?): Uri? = null
}
