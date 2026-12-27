package com.ensydo.nativeapp.ui.account

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.RecoveryKey
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalRipples
import com.ensydo.nativeapp.ui.SettingsFrame
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The recovery key in Settings at the phone's 412 dp: its group (light), the new key's three steps
 * (the password, light; the key with ways to keep it, dark; typed in again, light) and the check's
 * offer (dark).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RecoveryKeyScreenshotTest {
    private val key = RecoveryKey("K7QM-2P4D-9XHV-RT3B-WC8N-JF5A-6EZG-YS1K")
    private val actions = RecoveryKeyActionsVm({}, {}, {})

    private fun capture(name: String, sheet: Boolean, body: @Composable ColumnScope.() -> Unit) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            // The page itself, or a sheet of it.
            if (!sheet) SettingsFrame { Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), content = body) }
            else CompositionLocalProvider(LocalRipples provides true) {
                Column(Modifier.fillMaxWidth().background(LocalColors.current.popover).padding(vertical = 8.dp), content = body)
            }
        }
    }

    // @feature:backup.recovery-key-new
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun group() = capture("recovery-key-group-light", sheet = false) {
        RecoveryKeyGroup(NewRecoveryKeyState(saved = true), "a@example.com", actions)
    }

    // @feature:backup.recovery-key-new
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun password() = capture("recovery-key-password-light", sheet = true) {
        NewRecoveryKeyBody(NewRecoveryKeyState(error = "invalid_credentials"), "a@example.com", actions) {}
    }

    // @feature:backup.recovery-key
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun theKey() = capture("recovery-key-new-dark", sheet = true) {
        NewRecoveryKeyBody(NewRecoveryKeyState(key = key), "a@example.com", actions) {}
    }

    // @feature:backup.recovery-key-check
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun offer() = captureRoboImage("screenshots/recovery-check-offer-dark.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                RecoveryCheckHost(RecoveryCheckState(offered = true), 16.dp, RecoveryCheckActions({}, {}, {}, {}, {}))
            }
        }
    }
}
