package com.ensydo.app

import android.content.Context

/** The F-Droid build has no Play, so no install referrer (the Play build's InstallReferrer.kt). */
object InstallReferrer {
    fun get(c: Context, done: (String?) -> Unit) = done(null)
}
