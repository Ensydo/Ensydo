package com.ensydo.nativeapp.store

import android.app.Activity
import android.content.Context
import org.json.JSONObject

/** The F-Droid build has no Google code: F-Droid updates it (the Play build's PlayUpdate.kt). */
object PlayUpdate {
    const val BUILD = false

    fun info(c: Context, done: (JSONObject) -> Unit) = done(JSONObject().put("state", "unavailable"))

    fun start(a: Activity, done: (String) -> Unit) = done("unavailable")
}
