package com.ensydo.nativeapp.watch

import android.content.Context

/** The F-Droid build has no Google code: no Wearable Data Layer, so no watch app. */
object Wear : WatchLink.Layer {
    override fun watchHere(c: Context): Boolean = false

    override fun put(c: Context, view: String, asked: Long, done: () -> Unit) = Unit
}
