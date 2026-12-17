package com.ensydo.nativeapp.ui.account

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.screens.search.Ago
import org.json.JSONObject

/**
 * Settings › Account's signed-in devices, as the core lists them (`features/account/devices.rs`,
 * the outcome `sessions`' `devices`): this device first, which device each is, how long ago. Parsed
 * on the core's thread; the core's order kept.
 */
@Immutable
data class Devices(
    val rows: List<DeviceRow>,
    /** How many devices "Log out all other devices" ends; without any it isn't offered. */
    val others: Int,
) {
    companion object {
        fun parse(json: JSONObject): Devices {
            val rows = json.getJSONArray("rows")
            return Devices(List(rows.length()) { DeviceRow.parse(rows.getJSONObject(it)) }, json.optInt("others"))
        }
    }
}

/** One device: its session's id, which device it is, its icon, and when it was last active and logged in. */
@Immutable
data class DeviceRow(
    val id: String,
    val name: DeviceName,
    /** A phone or tablet (the phone icon, else the monitor). */
    val mobile: Boolean,
    /** This device: marked, and its Log out logs this device out. */
    val current: Boolean,
    /** When it was last active; null for just now. */
    val active: Ago?,
    /** When it logged in; null for just now. */
    val created: Ago?,
) {
    companion object {
        fun parse(json: JSONObject) = DeviceRow(
            json.getString("id"),
            DeviceName.parse(json.getJSONObject("name")),
            json.optBoolean("mobile"),
            json.optBoolean("current"),
            json.optJSONObject("active")?.let(Ago::parse),
            json.optJSONObject("created")?.let(Ago::parse),
        )
    }
}

/** Which device (the web's `deviceLabel` cases); a null browser is one the server couldn't tell. */
@Immutable
sealed interface DeviceName {
    data object Unknown : DeviceName

    data object App : DeviceName

    data object Cli : DeviceName

    data class Extension(val browser: String?) : DeviceName

    data class Browser(val browser: String?, val os: String?) : DeviceName

    companion object {
        private fun JSONObject.text(key: String) = if (isNull(key)) null else optString(key).ifEmpty { null }

        fun parse(json: JSONObject): DeviceName = when (json.optString("kind")) {
            "app" -> App
            "cli" -> Cli
            "extension" -> Extension(json.text("browser"))
            "browser" -> Browser(json.text("browser"), json.text("os"))
            else -> Unknown
        }
    }
}

/** Why the list failed: loading it, or logging a device out. */
enum class DevicesError { Load, LogOut }

/**
 * What the server says about itself for the privacy note (the core's `instance`, the web's
 * `InstanceInfo`): who runs it, its diagnostics (`none`, `off`, `on`), its usage statistics, its
 * emails and its push.
 */
@Immutable
data class InstanceInfo(
    val operatorName: String?,
    val operatorEmail: String?,
    val telemetry: String,
    val usageStats: Boolean,
    val email: Boolean,
    val fcm: Boolean,
) {
    companion object {
        private fun JSONObject.text(key: String) = if (isNull(key)) null else optString(key).ifEmpty { null }

        fun parse(json: JSONObject) = InstanceInfo(
            json.text("operatorName"),
            json.text("operatorEmail"),
            json.optString("telemetry", "off"),
            json.optBoolean("usageStats"),
            json.optBoolean("email", true),
            json.optBoolean("fcm", true),
        )
    }
}
