package com.ensydo.nativeapp.feedback

import android.content.Context
import androidx.startup.Initializer

/**
 * [Crashes.install] at each start of the app's own process, also when a reminder, a job or a push
 * started it: a crash there is noted too, and its report holds no panic's message (DYl66K28).
 * (Not in `:reader`, where no core runs.)
 */
class CrashStart : Initializer<Unit> {
    override fun create(context: Context) = Crashes.install(context)

    override fun dependencies(): List<Class<out Initializer<*>>> = emptyList()
}
