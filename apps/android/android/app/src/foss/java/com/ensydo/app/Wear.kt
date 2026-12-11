package com.ensydo.app

import android.content.Context

/** The F-Droid build has no Google code: no Wearable Data Layer, no watch app (the Play build's Wear.kt). */
object Wear {
    const val inBuild = false

    fun publish(c: Context, force: Boolean = false) {}
}
