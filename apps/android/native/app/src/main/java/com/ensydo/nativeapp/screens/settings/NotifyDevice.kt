package com.ensydo.nativeapp.screens.settings

import android.Manifest
import android.app.Application
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.compose.runtime.Immutable
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.capture.QuickAddNotice
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.push.WakeState
import com.ensydo.nativeapp.push.Wake
import com.ensydo.nativeapp.reminders.DeviceHealth
import com.ensydo.nativeapp.reminders.Health
import com.ensydo.nativeapp.reminders.HealthFix
import com.ensydo.nativeapp.reminders.Notices
import com.ensydo.nativeapp.reminders.NotifyAsk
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
    /** On this phone: what keeps reminders from coming on time; null until read. */
    val health: DeviceHealth? = null,
    /** The test reminder was asked for: it comes in a minute. */
    val testSent: Boolean = false,
    /** The quick-add notification is on (capture.quick-add-notification); null until read. */
    val quickAdd: Boolean? = null,
    /** How updates from other devices arrive (reminders.push-choice); null until read, or the background sync off. */
    val wake: WakeState? = null,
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
            val asks = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                app.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            val health = runCatching { Health.read(app) }.getOrNull()
            // The same answer as On this phone's: allowed, and neither reminders' channel off.
            val on = health?.notifications ?: runCatching { NotifyAsk.allowed(app) }.getOrDefault(false)
            val quickAdd = runCatching { QuickAddNotice.on(app) }.getOrNull()
            val wake = runCatching { Wake.state(app) }.getOrNull()
            _state.update { it.copy(allowed = on, asks = asks, testFailed = it.testFailed && !on, health = health, quickAdd = quickAdd, wake = wake) }
        }
    }

    /**
     * Instant updates through [choice] ("auto", "off", a distributor): kept on this phone, the
     * distributor registered or let go, the server told; then the row shows what it gave (a
     * distributor's endpoint comes a moment later: the row says it's being set up until then).
     */
    // @feature:reminders.push-choice
    fun chooseWake(choice: String) {
        _state.update { s -> s.copy(wake = s.wake?.copy(choice = choice)) }
        viewModelScope.launch(Dispatchers.IO) {
            runCatching { Wake.choose(app, choice, DeviceKeys(app).session()) }
            val wake = runCatching { Wake.state(app) }.getOrNull()
            _state.update { it.copy(wake = wake) }
        }
    }

    /** Shows the test notification. */
    fun test() {
        viewModelScope.launch(Dispatchers.IO) {
            val shown = runCatching { Notices.test(app) }.getOrDefault(false)
            _state.update { it.copy(testFailed = !shown) }
        }
    }

    /** The test reminder, in a minute, through an alarm as a reminder comes. */
    // @feature:reminders.device-health
    fun testLater() {
        viewModelScope.launch(Dispatchers.IO) {
            // Sent only when it can come: notifications allowed and the alarm set; else the row says they're off.
            val allowed = runCatching { NotifyAsk.allowed(app) }.getOrDefault(false)
            val sent = allowed && runCatching { Health.testLater(app) }.isSuccess
            val health = if (sent) null else runCatching { Health.read(app) }.getOrNull()
            _state.update { it.copy(testSent = sent, testFailed = !sent, allowed = allowed, health = health ?: it.health) }
        }
    }

    /** Settings' switch for the quick-add notification. */
    // @feature:capture.quick-add-notification
    fun quickAdd(on: Boolean) {
        _state.update { it.copy(quickAdd = on) }
        viewModelScope.launch(Dispatchers.IO) { runCatching { QuickAddNotice.set(app, on) } }
    }

    /** The system's page that fixes [what]; none when they were only off here and are on now. */
    fun fix(what: HealthFix): List<Intent> {
        if (what != HealthFix.Notifications || !NotifyAsk.backOn(app)) return Health.fix(app, what)
        refresh()
        return emptyList()
    }
}
