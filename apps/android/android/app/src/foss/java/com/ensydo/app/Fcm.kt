package com.ensydo.app

import android.content.Context

/** The F-Droid build has no Google code: no FCM (the Play build's Fcm.kt has it). */
object Fcm {
    const val inBuild = false

    fun available(c: Context, project: String?): Boolean = false

    fun token(c: Context, done: (String?) -> Unit) = done(null)
}
