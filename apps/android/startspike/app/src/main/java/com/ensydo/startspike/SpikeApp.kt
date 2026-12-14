package com.ensydo.startspike

import android.app.Application

/** Starts the data path as early as the process allows: before the activity exists. */
class SpikeApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Start.mark("app")
        Start.begin(this)
    }
}
