package com.ensydo.nativeapp.screens.settings

import android.Manifest
import android.app.Application
import android.app.NotificationManager
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import androidx.compose.runtime.Immutable
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.reminders.Notices
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** Notifications on this device, as Settings shows them. */
@Immutable
data class DeviceNotify(
    /** Android lets the app post notifications; `null` until read. */
    val allowed: Boolean? = null,
    /** The permission isn't given (Android 13 on): turning them on asks with Android's prompt. */
    val asks: Boolean = false,
    /** The last test notification couldn't show. */
    val testFailed: Boolean = false,
)

/**
 * This device's notifications (Settings › Notifications' first rows, the web's "Notifications on
 * this device"): whether Android lets the app post them, read off the main thread and again when
 * the app comes back (from the system's settings or the permission prompt), and the test
 * notification. Turning them on or off is Android's: its prompt, else its settings page.
 */
class NotifyDevice(private val app: Application) : AndroidViewModel(app) {
    private val _state = MutableStateFlow(DeviceNotify())
    val state: StateFlow<DeviceNotify> = _state.asStateFlow()

    /** Reads whether they're allowed. */
    fun refresh() {
        viewModelScope.launch(Dispatchers.IO) {
            val on = runCatching { app.getSystemService(NotificationManager::class.java).areNotificationsEnabled() }.getOrDefault(false)
            val asks = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                app.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            _state.update { it.copy(allowed = on, asks = asks, testFailed = it.testFailed && !on) }
        }
    }

    /** Shows the test notification. */
    fun test() {
        viewModelScope.launch(Dispatchers.IO) {
            val shown = runCatching { Notices.test(app) }.getOrDefault(false)
            _state.update { it.copy(testFailed = !shown) }
        }
    }

    /** The system's notification settings for the app, where they're turned on or off. */
    fun systemSettings(): Intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, app.packageName)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
}
