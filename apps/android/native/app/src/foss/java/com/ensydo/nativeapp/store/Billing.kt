package com.ensydo.nativeapp.store

import android.app.Activity
import android.content.Context
import org.json.JSONObject

/** The F-Droid build has no Google code and sells nothing in the app (the Play build's Billing.kt). */
object Billing {
    const val BUILD = false

    var onUpdate: ((JSONObject) -> Unit)? = null

    fun products(context: Context, ids: List<String>, done: (JSONObject) -> Unit) =
        done(JSONObject().put("error", "unavailable"))

    fun buy(
        activity: Activity,
        product: String,
        basePlan: String,
        offerId: String?,
        accountId: String,
        oldToken: String?,
        done: (JSONObject) -> Unit,
    ) = done(JSONObject().put("result", "failed").put("error", "unavailable"))

    fun purchases(context: Context, done: (JSONObject) -> Unit) =
        done(JSONObject().put("error", "unavailable"))
}
