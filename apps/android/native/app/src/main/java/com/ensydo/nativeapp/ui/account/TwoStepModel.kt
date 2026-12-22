package com.ensydo.nativeapp.ui.account

import androidx.compose.runtime.Immutable
import org.json.JSONObject

/**
 * How one of Settings › Two-step sign-in's account flows ended (the core's `Outcome`s
 * `twoStepInfo`, `twoStepSetup`, `backupCodes`, `twoStepOff` and `reauthed`), parsed on the core's
 * thread. The secret, its link and the backup codes stay out of `toString`, so no log shows them.
 */
sealed interface TwoStepEnd {
    /** Whether it's on, since when (ms) and how many backup codes are left. */
    @Immutable
    data class Info(val on: Boolean, val since: Long?, val backupCodes: Int) : TwoStepEnd

    /** The authenticator's secret: as the core grouped it for typing, raw for copying, and its `otpauth://` link. */
    @Immutable
    class Setup(val secret: String, val grouped: String, val uri: String) : TwoStepEnd {
        override fun toString() = "Setup"
    }

    /** The backup codes, shown once. */
    @Immutable
    class Codes(val codes: List<String>) : TwoStepEnd {
        override fun toString() = "Codes(${codes.size})"
    }

    data object Off : TwoStepEnd

    /** The user proved it's them: the change that asked goes again. */
    data object Reauthed : TwoStepEnd

    companion object {
        /** The core's outcomes this parses. */
        val OUTCOMES = setOf("twoStepInfo", "twoStepSetup", "backupCodes", "twoStepOff", "reauthed")

        /** [result] (an `Outcome` whose `outcome` is one of [OUTCOMES]) as a [TwoStepEnd]. */
        fun parse(result: JSONObject): TwoStepEnd = when (result.optString("outcome")) {
            "twoStepInfo" -> result.getJSONObject("info").let { i ->
                Info(i.getBoolean("on"), if (i.has("since")) i.getLong("since") else null, i.optInt("backupCodes"))
            }
            "twoStepSetup" -> result.getJSONObject("setup").let { s ->
                Setup(s.getString("secret"), s.getString("grouped"), s.getString("uri"))
            }
            "backupCodes" -> result.getJSONArray("codes").let { a -> Codes(List(a.length()) { a.getString(it) }) }
            "twoStepOff" -> Off
            else -> Reauthed
        }
    }
}
