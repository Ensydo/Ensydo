package com.ensydo.nativeapp

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.IntentSender
import android.net.Uri

/** The F-Droid build has no Google code: no document scanner (the Play build's Scanner.kt). */
object Scanner {
    @Suppress("UNUSED_PARAMETER")
    fun available(c: Context): Boolean = false

    @Suppress("UNUSED_PARAMETER")
    fun start(a: Activity, ready: (IntentSender) -> Unit, failed: () -> Unit) = failed()

    @Suppress("UNUSED_PARAMETER")
    fun pdf(data: Intent?): Uri? = null
}
