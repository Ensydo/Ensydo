package com.ensydo.nativeapp.store

import android.app.Activity

/** The F-Droid build has no Google code and never asks for a store review (the Play build's Review.kt). */
object Review {
    const val BUILD = false

    fun ask(a: Activity, done: (String) -> Unit) = done("unavailable")
}
