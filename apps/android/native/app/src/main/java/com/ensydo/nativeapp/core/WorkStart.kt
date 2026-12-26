package com.ensydo.nativeapp.core

import android.content.Context
import android.util.Log
import androidx.startup.Initializer
import androidx.work.Configuration
import androidx.work.WorkManager

/**
 * WorkManager's own start (its manifest entry is taken out for this one), with somewhere to say
 * that its database didn't open. Without that it throws on its own thread, so on a full phone the
 * app would close at every start, before anything here could say why (s0w7UGSM).
 */
class WorkStart : Initializer<WorkManager> {
    override fun create(context: Context): WorkManager {
        WorkManager.initialize(context, configuration())
        return WorkManager.getInstance(context)
    }

    override fun dependencies(): List<Class<out Initializer<*>>> = emptyList()

    companion object {
        /** The work waits for a start that has room again; the class only, never what the error says. */
        fun configuration(): Configuration = Configuration.Builder()
            .setInitializationExceptionHandler { Log.w("Ensydo", "background work can't start: ${(it.cause ?: it)::class.simpleName}") }
            .build()
    }
}
