package com.ensydo.nativeapp.push

import android.content.Context

/** The F-Droid build has no Google code: no FCM (the Play build's Fcm.kt has it). */
object Fcm : Wake.Google {
    override fun available(c: Context, project: String?) = false

    override fun token(c: Context, done: (String?) -> Unit) = done(null)

    override fun forget(c: Context) = Unit
}
