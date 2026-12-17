package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The account sheet's body at the phone's 412 dp, light and dark (offline in dark, its other
 * look), and the "Log out anyway?" dialog, against the recorded images in app/screenshots.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AccountSheetScreenshotTest {
    private fun capture(name: String, view: AccountView) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            // Animations off: the syncing arrows hold still for the picture.
            CompositionLocalProvider(LocalMotion provides Motion(reduced = true)) {
                Box(Modifier.fillMaxWidth().background(LocalColors.current.popover)) { AccountSheetBody(view, noAccountActions) }
            }
        }
    }

    // @feature:account.menu
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("account-sheet-light", previewAccount)

    // @feature:account.menu
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("account-sheet-dark", previewAccount.copy(sync = SyncShown.Offline, theme = ThemeChoice.DARK))

    // @feature:sync.status
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun syncFailed() = capture("account-sheet-sync-error-light", previewAccount.copy(sync = SyncShown.Error))

    // @feature:sync.status
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun syncing() = capture("account-sheet-syncing-dark", previewAccount.copy(sync = SyncShown.Syncing, theme = ThemeChoice.DARK))

    // @feature:account.logout
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun logoutDialog() = captureRoboImage("screenshots/logout-dialog-light.png") {
        EnsydoTheme { LogoutDialog(3, {}, {}) }
    }
}
