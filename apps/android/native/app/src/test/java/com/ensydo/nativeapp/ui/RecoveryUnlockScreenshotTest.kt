package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.RecoverAsk
import com.ensydo.nativeapp.UiState
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The recovery key's step of a sign-in at the phone's 412 dp: after an admin reset (light), a passphrase from before with a wrong key (dark). */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RecoveryUnlockScreenshotTest {
    private val state = UiState(phase = Phase.SignedOut)

    private fun capture(name: String, state: UiState, ask: RecoverAsk) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme { Column(Modifier.fillMaxWidth().background(LocalColors.current.popover)) { RecoveryUnlockBody(state, ask, {}, {}) } }
    }

    // @feature:account.unlock-recovery-key
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun afterReset() = capture("recover-key-light", state, RecoverAsk(passphrase = false))

    // @feature:account.unlock-recovery-key
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun passphrase() = capture("recover-key-dark", state.copy(signInError = "wrong_recovery_key"), RecoverAsk(passphrase = true))
}
